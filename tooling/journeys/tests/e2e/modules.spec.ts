import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import { pack } from "@repo/package-checks/pack";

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

test("a site takes reservations with another author's module, and staff release a seat", async ({
  createSite,
  request,
  page,
}) => {
  await using host = await mkdtempDisposable(join(tmpdir(), "pakshi-catalogue-"));
  const catalogue = await installHost(host.path);
  const directory = await createSite("gallery");
  await copyFile(new URL("src/site.ts", example), join(directory, "src/reservations.ts"));
  const config = join(directory, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { reservations } from "./src/reservations.ts";\n' +
      source.replace("modules: {", "modules: { places: reservations(1),"),
  );
  await writeFile(
    join(directory, "src/routes/reserve.ts"),
    `import { createFileRoute } from "@tanstack/react-router";
     export const Route = createFileRoute("/reserve")({
       server: { handlers: { POST: async ({ context, request }) =>
         Response.json(await context.site.places.reserve(await request.text())) } }
     });`,
  );
  await run("pnpm", ["check"], {
    cwd: directory,
    env: { ...process.env, PAKSHI_CATALOGUE: catalogue },
  });
  await using site = await launch(
    { directory, catalogue },
    "--built",
    "--fresh",
    "--owner=owner@example.com",
  );
  async function reserve(reference: string) {
    const result = await request.post(new URL("/reserve", site.site).href, { data: reference });
    await expect(result).toBeOK();
    return result.json();
  }
  expect(await reserve("alice")).toBe("reserved");
  expect(await reserve("ben")).toBe("waiting");

  await acceptInvitation(page, site.inviteFile);
  const menu = page.getByRole("link", { name: /^Seats/ });
  await menu.click();
  await expect(menu).toContainText("1 waiting");
  const alice = page.getByRole("row").filter({ hasText: "alice" });
  await alice.getByRole("button", { name: "Release seat" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Release seat" }).click();
  await expect(page.getByRole("rowheader")).toHaveText(["ben"]);
  // A background job gives the free seat to the next person.
  await expect.poll(() => reserve("ben")).toBe("reserved");
});
