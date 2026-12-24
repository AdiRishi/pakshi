import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtempDisposable, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import { pack } from "@repo/package-checks/pack";

import { authenticatedResponse } from "../http.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";

const run = promisify(execFile);
const example = new URL("../../../../examples/reservations/", import.meta.url);

async function installHost(cwd: string) {
  const packages = pack(cwd, ["@pakshi/runtime"]);
  const versions = await Promise.all(
    ["effect", "drizzle-orm"].map(async (name) => {
      const file = await readFile(new URL(`node_modules/${name}/package.json`, example), "utf8");
      const { version }: { version: string } = JSON.parse(file);
      return [name, version];
    }),
  );
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: { ...packages, ...Object.fromEntries(versions) },
    }),
  );
  await run("pnpm", ["install", "--prefer-offline", "--ignore-scripts"], { cwd });
  await mkdir(join(cwd, "src"));
  const catalogue = join(cwd, "modules.json");
  await copyFile(new URL("modules.json", example), catalogue);
  await copyFile(new URL("src/runtime.ts", example), join(cwd, "src/runtime.ts"));
  return catalogue;
}

test("an independently installed module keeps its reservations when the SDK name changes", async ({
  createSite,
  request,
  page,
}) => {
  test.setTimeout(120_000);
  await using host = await mkdtempDisposable(join(tmpdir(), "pakshi-catalogue-"));
  const catalogue = await installHost(host.path);
  const cwd = await createSite("gallery");
  await copyFile(new URL("src/site.ts", example), join(cwd, "src/reservations.ts"));
  const config = join(cwd, "pakshi.config.ts");
  const original = await readFile(config, "utf8");
  async function configure(alias: string, capacity = 1) {
    await writeFile(
      config,
      'import { reservations } from "./src/reservations.ts";\n' +
        original.replace("modules: {", `modules: { ${alias}: reservations(${capacity}),`),
    );
    await writeFile(
      join(cwd, "src/routes/reserve.ts"),
      `import { createFileRoute } from "@tanstack/react-router";
       export const Route = createFileRoute("/reserve")({
         server: { handlers: { POST: async ({ context, request }) =>
           Response.json(await context.site.${alias}.reserve(await request.text())) } }
       });`,
    );
  }
  await configure("places", 0);
  await run("pnpm", ["build"], { cwd });
  await expect(
    run(
      "pnpm",
      [
        "exec",
        "pakshi",
        "deploy",
        "--prebuilt",
        "--name",
        "gallery",
        "--account-id",
        "0".repeat(32),
      ],
      {
        cwd,
        env: { ...process.env, PAKSHI_CATALOGUE: catalogue },
      },
    ),
  ).rejects.toThrow("capacity");
  await configure("places");
  const missing = join(host.path, "empty.json");
  await writeFile(missing, "{}");
  await expect(
    run("pnpm", ["check"], { cwd, env: { ...process.env, PAKSHI_CATALOGUE: missing } }),
  ).rejects.toThrow("The host has not approved the reservations module.");
  async function reserve(site: string, reference: string) {
    const result = await request.post(new URL("/reserve", site).href, { data: reference });
    await expect(result).toBeOK();
    return result.json();
  }
  {
    await using first = await launch({ directory: cwd, catalogue }, "--built");
    expect(await reserve(first.site, "alice")).toBe("reserved");
  }
  const changed = join(host.path, "changed.json");
  await writeFile(changed, JSON.stringify({ reservations: "./changed.ts" }));
  await writeFile(
    join(host.path, "changed.ts"),
    `import { defineModule } from "@pakshi/runtime";
    import { Effect, Schema } from "effect";
    export default defineModule({
      name: "reservations",
      options: Schema.Struct({ capacity: Schema.Int }),
      migrations: [["CREATE TABLE reservations_other (id TEXT) STRICT"]],
      make: () => Effect.succeed({}),
    });`,
  );
  await expect(
    run(join(cwd, "node_modules/.bin/pakshi"), ["dev", "--built"], {
      cwd,
      env: { ...process.env, PAKSHI_CATALOGUE: changed },
      timeout: 30_000,
    }),
  ).rejects.toThrow("Migration 1 of reservations");
  await configure("tickets");
  await run("pnpm", ["check"], { cwd, env: { ...process.env, PAKSHI_CATALOGUE: catalogue } });
  await using next = await launch(
    { directory: cwd, catalogue },
    "--built",
    "--owner=owner@example.com",
  );
  expect(await reserve(next.site, "ben")).toBe("waiting");
  expect(await reserve(next.site, "alice")).toBe("reserved");
  expect(await reserve(next.site, "cara")).toBe("waiting");

  // Studio draws the page that the module describes, and only offers what the module can do.
  await acceptInvitation(page, next.inviteFile);
  const menu = page.getByRole("link", { name: /^Seats/ });
  await menu.click();
  await expect(menu).toContainText("2 waiting");
  const seats = page.getByRole("rowheader");
  await expect(seats).toHaveText(["alice", "ben", "cara"]);
  await expect(page.getByRole("button", { name: "Add record" })).toHaveCount(0);
  await expect(page.getByLabel("Add a filter")).toHaveCount(0);
  await page.getByRole("button", { name: "Show ben" }).click();
  const details = page.getByRole("dialog", { name: "ben" });
  await expect(details.getByText("Waiting")).toBeVisible();
  await expect(details.getByRole("button", { name: "Delete record" })).toHaveCount(0);
  await details.getByRole("button", { name: "Close" }).click();
  const alice = page.getByRole("row").filter({ hasText: "alice" });
  const releasing = page.getByRole("alertdialog", { name: "Release seat for alice?" });
  await alice.getByRole("button", { name: "Release seat" }).click();
  await expect(releasing).toContainText("The next person on the waiting list gets it.");
  await releasing.getByRole("button", { name: "Go back" }).click();
  await expect(seats).toHaveCount(3);

  // The count follows at once, and the focus stays on the page although the row has gone. The
  // list comes last, so the dialog has closed and given the focus back before the row goes.
  const focused = page.locator("#content:focus-within");
  const counted = page.waitForResponse((reply) => reply.url().endsWith("/studio/badges"));
  await page.route(
    (url) => url.pathname.endsWith("/seats.list"),
    async (route) => {
      await (await counted).finished();
      await route.continue();
    },
    { times: 1 },
  );
  const cara = page.getByRole("row").filter({ hasText: "cara" });
  await cara.getByRole("button", { name: "Release seat" }).click();
  await page
    .getByRole("alertdialog", { name: "Release seat for cara?" })
    .getByRole("button", { name: "Release seat" })
    .click();
  await expect(seats).toHaveText(["alice", "ben"]);
  await expect(menu).toContainText("1 waiting");
  await expect(focused).toBeVisible();

  // Staff free the seat, and a background job gives it to the next person.
  await alice.getByRole("button", { name: "Release seat" }).click();
  await releasing.getByRole("button", { name: "Release seat" }).click();
  await expect(seats).toHaveText(["ben"]);
  await expect
    .poll(async () => (await next.staff.post("api/reservations/seats.list", { data: {} })).json())
    .toMatchObject({ items: [{ reference: "ben", status: "reserved" }] });

  // Someone else releases the last seat while its button has the focus.
  const ben = page.getByRole("button", { name: "Release seat" });
  await ben.focus();
  const { items } = await (
    await next.staff.post("api/reservations/seats.list", { data: {} })
  ).json();
  await next.staff.post("api/reservations/seats.run.release", {
    data: { id: items[0].id, input: {}, key: "elsewhere" },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(seats).toHaveCount(0);
  await expect(focused).toBeVisible();
});

test("an installed workflow keeps the promised terms and its SDK after a new build", async ({
  createSite,
}) => {
  test.setTimeout(180_000);
  await using host = await mkdtempDisposable(join(tmpdir(), "pakshi-workflow-"));
  const catalogue = await installHost(host.path);
  const directory = await createSite("bookings");
  const project = { directory, catalogue };
  const cwd = { cwd: directory, env: { ...process.env, PAKSHI_CATALOGUE: catalogue } };
  await copyFile(new URL("src/site.ts", example), join(directory, "src/site.ts"));
  const config = join(directory, "pakshi.config.ts");
  const original = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { reservations } from "./src/site.ts";\n' +
      original.replace("modules: {", "modules: { places: reservations(2),"),
  );
  await mkdir(join(directory, "src/workflows"));
  const entry = join(directory, "src/workflows/booking.ts");
  const source = await readFile(new URL("src/workflows/booking.ts", example), "utf8");
  await writeFile(entry, source);
  await run("pnpm", ["check"], cwd);

  const start = (key: string) => ({ data: { name: "booking", key, input: { bookingId: key } } });
  const approval = { data: { type: "staff-decision", payload: { approved: true } } };
  let first: { id: string; revision: string };
  {
    await using app = await launch(project, "--built");
    first = await (await app.staff.post("/workflows", start("early"))).json();
    await expect
      .poll(async () => (await app.staff.get("/workflows/" + first.id)).json())
      .toMatchObject({
        status: expect.stringMatching(/^(running|waiting)$/u),
        issue: null,
      });
  }

  await writeFile(entry, source.replace("const hours = 48", "const hours = 24"));
  await run("pnpm", ["build"], cwd);
  await writeFile(entry, "throw new Error('Unreviewed code');");
  await using app = await launch(project, "--built");
  const retry = await (await app.staff.post("/workflows", start("early"))).json();
  expect(retry).toMatchObject({ id: first.id, revision: first.revision });
  const next: { id: string; revision: string } = await (
    await app.staff.post("/workflows", start("late"))
  ).json();
  expect(next.revision).not.toBe(first.revision);
  for (const [run, hours] of [
    [first, 48],
    [next, 24],
  ] as const) {
    const path = "/workflows/" + run.id;
    await app.staff.post(path + "/signals", approval);
    await expect
      .poll(async () => (await app.staff.get(path)).json(), { timeout: 15_000 })
      .toMatchObject({
        status: "complete",
        issue: null,
        output: { status: "reserved", hours },
      });
  }
});

test("removing a local workflow stops new starts but preserves the waiting run", async ({
  createSite,
}) => {
  const directory = await createSite("terms");
  await mkdir(join(directory, "src/workflows"));
  const entry = join(directory, "src/workflows/terms.ts");
  await copyFile(new URL("src/workflows/terms.ts", example), entry);
  await using app = await launch(directory);
  const start = (key: string) => ({ data: { name: "terms", key, input: { bookingId: key } } });
  const run: { id: string } = await (await app.staff.post("/workflows", start("first"))).json();
  await unlink(entry);
  await expect(async () => {
    const catalogue = await authenticatedResponse(app.staff.get("/workflow-catalogue"));
    expect(await catalogue.json()).toMatchObject({ active: [], required: [{ name: "terms" }] });
  }).toPass({ timeout: 15_000 });
  const rejected = await app.staff.post("/workflows", {
    ...start("second"),
    failOnStatusCode: false,
  });
  expect(rejected.status()).toBe(404);
  const path = "/workflows/" + run.id;
  await app.staff.post(path + "/signals", {
    data: { type: "staff-decision", payload: { approved: true } },
  });
  await expect
    .poll(async () => (await app.staff.get(path)).json())
    .toMatchObject({
      status: "complete",
      output: { bookingId: "first", hours: 48 },
    });
});
