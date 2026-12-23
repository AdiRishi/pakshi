import { execFile } from "node:child_process";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { launch, test } from "../installed-site.ts";

const run = promisify(execFile);

test("an installed site recovers a sessionless manual run once after restart", async ({
  createSite,
  request,
}) => {
  test.setTimeout(180_000);
  const cwd = await createSite("weekly-report");
  const [auth] = await Array.fromAsync(glob("pakshi-packages/pakshi-auth-*.tgz", { cwd }));
  if (!auth) throw new Error("The local kit is missing Auth.");
  await run("pnpm", ["add", "--offline", "./" + auth], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const worker = join(cwd, "src/worker.ts");
  const starter = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { auth } from "@pakshi/auth";\nimport { schedule, on, defineDiscount } from "pakshi";\n' +
      starter.replace("modules: {", "modules: { accounts: auth(),").replace(
        /\}\);\s*$/u,
        `}, [
      schedule({
        name: "weekly", cron: "0 9 * * MON", timezone: "Europe/London",
        async run({ site, manual, attempt, timezone }) {
          if (!manual || timezone !== "Europe/London") throw new Error("Unexpected time");
          if (await site.accounts.currentUser()) throw new Error("Visitor leaked");
          await site.content.services.list();
          if (attempt === 1) throw new Error("Staff-only details");
        }
      }),
      on("checkout.paid", async () => { throw new Error("Wrong callback"); }),
      defineDiscount("group", async () => null)
    ]);`,
      ),
  );
  await writeFile(
    worker,
    'import { runJob, runDiscount, type JobInvocation, type DiscountInvocation } from "pakshi/server";\n' +
      (await readFile(worker, "utf8")).replace(
        "override async fetch",
        `
      job(input: JobInvocation) { return runJob(config, this.env, input) }
      discount(input: DiscountInvocation) { return runDiscount(config, this.env, input) }
      override async fetch`,
      ),
  );
  await run("pnpm", ["check"], { cwd });
  const trigger = { data: { name: "weekly", key: "staff-try" } };
  let deliveryId: string;
  {
    await using first = await launch(cwd, "--built");
    const publicRequest = await request.post(new URL("/jobs/trigger", first.site).href, trigger);
    expect(publicRequest.ok()).toBe(false);
    expect(await (await first.staff.post("jobs/trigger", trigger)).json()).toEqual({
      triggered: true,
    });
    const report = await (await first.staff.get("jobs")).json();
    expect(report.schedules).toMatchObject([{ name: "weekly", timezone: "Europe/London" }]);
    expect(report.deliveries).toMatchObject([
      { status: "pending", attempts: 1, error: "Handler failed" },
    ]);
    expect(JSON.stringify(report)).not.toMatch(/Staff-only details|staff-try/u);
    deliveryId = report.deliveries[0].deliveryId;
  }
  await using restarted = await launch(cwd, "--built");
  expect(await (await restarted.staff.post("jobs/trigger", trigger)).json()).toEqual({
    triggered: false,
  });
  await expect
    .poll(async () => (await (await restarted.staff.get("jobs")).json()).deliveries, {
      timeout: 85_000,
      intervals: [1000, 3000, 5000],
    })
    .toMatchObject([{ deliveryId, status: "sent", attempts: 2, error: null }]);
});
