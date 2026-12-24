import { execFile } from "node:child_process";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { launch, test } from "../installed-site.ts";

const run = promisify(execFile);

test("an installed site shows why a scheduled job failed and finishes a later run", async ({
  createSite,
  request,
}) => {
  test.setTimeout(180_000);
  const cwd = await createSite("weekly-report");
  const [auth] = await Array.fromAsync(glob("pakshi-packages/pakshi-auth-*.tgz", { cwd }));
  if (!auth) throw new Error("The local kit is missing Auth.");
  await run("pnpm", ["add", "--offline", "./" + auth], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const starter = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { auth } from "@pakshi/auth";\nimport { collection, defineDiscount, integer, on, schedule } from "pakshi";\n' +
      starter
        .replace(
          "collections: {",
          "collections: { reports: collection({ fields: { attempt: integer() } }),",
        )
        .replace("modules: {", "modules: { accounts: auth(),")
        .replace(
          /\}\);\s*$/u,
          `}, [
      schedule({
        name: "weekly", cron: "0 9 * * MON", timezone: "Europe/London",
        async run({ site, manual, attempt, timezone, deliveryId }) {
          if (!manual || timezone !== "Europe/London") throw new Error("Unexpected time");
          if (await site.accounts.currentUser()) throw new Error("Visitor leaked");
          await site.content.services.list();
          const earlier = await site.data.reports.count();
          await site.data.reports.createIfAbsent(deliveryId, { attempt });
          if (earlier === 0) throw new Error("The mail server is busy.");
        }
      }),
      on("checkout.paid", async () => { throw new Error("Wrong callback"); }),
      defineDiscount("group", async () => null)
    ]);`,
        ),
  );
  await expect(run("pnpm", ["check"], { cwd })).rejects.toMatchObject({
    stderr: expect.stringContaining("Add the pakshi method"),
  });
  const worker = join(cwd, "src/worker.ts");
  await writeFile(
    worker,
    'import { runSiteCall, type SiteCall } from "pakshi/server";\n' +
      (await readFile(worker, "utf8")).replace(
        "override async fetch",
        `pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }
      override async fetch`,
      ),
  );
  await run("pnpm", ["check"], { cwd });

  const weekly = { data: { module: "site", name: "weekly", id: crypto.randomUUID() } };
  const reports = { data: { collection: "reports" } };
  {
    await using first = await launch(cwd, "--built");
    const visitor = await request.post(new URL("/api/jobs/run", first.site).href, weekly);
    expect(visitor.ok()).toBe(false);
    expect(await (await first.staff.post("api/jobs/run", weekly)).json()).toEqual({
      started: true,
    });
    const jobs = async () => (await first.staff.post("api/jobs/list", { data: {} })).json();
    await expect.poll(jobs).toMatchObject({
      schedules: [{ module: "site", name: "weekly", timezone: "Europe/London" }],
      failures: [{ status: "retrying", attempts: 1, error: "The mail server is busy." }],
    });
    const again = { data: { ...weekly.data, id: crypto.randomUUID() } };
    await first.staff.post("api/jobs/run", again);
    const saved = async () => (await first.staff.post("api/data/list", reports)).json();
    await expect.poll(saved).toMatchObject({ items: [{}, {}] });
  }
  await using restarted = await launch(cwd, "--built");
  expect(await (await restarted.staff.post("api/data/list", reports)).json()).toMatchObject({
    items: [{ attempt: 1 }, { attempt: 1 }],
  });
});
