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
  const kit = "pakshi-packages/pakshi-{auth,email}-[0-9]*.tgz";
  const archives = (await Array.fromAsync(glob(kit, { cwd }))).map((archive) => "./" + archive);
  expect(archives).toHaveLength(2);
  await run("pnpm", ["add", "--offline", ...archives], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const starter = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { auth } from "@pakshi/auth";\nimport { email } from "@pakshi/email";\nimport { collection, defineDiscount, integer, on, schedule } from "pakshi";\n' +
      starter
        .replace(
          "collections: {",
          "collections: { reports: collection({ fields: { attempt: integer() } }),",
        )
        .replace("modules: {", "modules: { accounts: auth(), email: email(),")
        .replace(
          /\}\);\s*$/u,
          `}, [
      schedule({
        name: "weekly", cron: "0 9 * * MON", timeZone: "Europe/London",
        async run({ site, manual, attempt, timeZone, deliveryId }) {
          if (!manual || timeZone !== "Europe/London") throw new Error("Unexpected time");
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
  const reports = { data: {} };
  {
    await using first = await launch(cwd, "--built");
    const visitor = await request.post(new URL("/api/jobs/run", first.site).href, weekly);
    expect(visitor.ok()).toBe(false);
    expect(await (await first.staff.post("api/jobs/run", weekly)).json()).toEqual({
      started: true,
    });
    const jobs = async () => (await first.staff.post("api/jobs/list", { data: {} })).json();
    await expect.poll(jobs).toMatchObject({
      schedules: expect.arrayContaining([
        expect.objectContaining({ module: "site", name: "weekly", timeZone: "Europe/London" }),
      ]),
      failures: [{ status: "retrying", attempts: 1, error: "The mail server is busy." }],
    });
    const again = { data: { ...weekly.data, id: crypto.randomUUID() } };
    await first.staff.post("api/jobs/run", again);
    const saved = async () => (await first.staff.post("api/data/reports.list", reports)).json();
    await expect.poll(saved).toMatchObject({ items: [{}, {}] });
  }
  const working = await readFile(config, "utf8");
  await writeFile(
    config,
    working.replace(
      'if (earlier === 0) throw new Error("The mail server is busy.");',
      'throw new Error("The mail server moved.");',
    ),
  );
  await using restarted = await launch(cwd);
  expect(await (await restarted.staff.post("api/data/reports.list", reports)).json()).toMatchObject(
    {
      items: [{ attempt: 1 }, { attempt: 1 }],
    },
  );

  // A local queue is empty after a restart or a reload, so its waiting jobs become failures.
  const failures = async () => {
    const response = await restarted.staff.post("api/jobs/list", { data: {} });
    return (await response.json()).failures;
  };
  const retry = async () => {
    const lost = { data: { id: weekly.data.id } };
    const response = await restarted.staff.post("api/jobs/retry", lost);
    expect(await response.json()).toEqual({ retried: true });
  };
  expect(await failures()).toMatchObject([
    { status: "failed", attempts: 1, error: "The mail server is busy." },
  ]);
  await retry();
  await expect
    .poll(failures)
    .toMatchObject([{ status: "retrying", error: "The mail server moved." }]);
  await writeFile(config, working);
  // The Runtime restarts twice and drops connections. It gives up on the lost job only at the end,
  // so staff can retry as soon as they see the failure.
  await expect(async () => {
    expect(await failures()).toMatchObject([{ status: "failed" }]);
  }).toPass({ timeout: 15_000, intervals: [10] });
  await retry();
  await expect.poll(failures).toEqual([]);
});

test("every email arrives when the configuration changes while they wait", async ({
  createSite,
}) => {
  const cwd = await createSite("mailing");
  await run("pnpm", ["add", "--prefer-offline", "@pakshi/email"], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const starter = await readFile(config, "utf8");
  const mailing = `}, [
    schedule({
      name: "mailing", cron: "0 9 * * MON", timeZone: "Europe/London",
      async run({ site }) {
        for (let member = 0; member < 150; member++)
          await site.email.send({
            to: "member" + member + "@example.com", subject: "Walk moved", text: "See you there.",
          });
      },
    }),
  ]);`;
  await writeFile(
    config,
    'import { email } from "@pakshi/email";\nimport { schedule } from "pakshi";\n' +
      starter.replace("modules: {", "modules: { email: email(),").replace(/\}\);\s*$/u, mailing),
  );
  const worker = join(cwd, "src/worker.ts");
  const source = await readFile(worker, "utf8");
  await writeFile(
    worker,
    'import { runSiteCall, type SiteCall } from "pakshi/server";\n' +
      source.replace(
        "override async fetch",
        "pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }\n  override async fetch",
      ),
  );
  await using site = await launch(cwd);
  const mail = { module: "site", name: "mailing", id: crypto.randomUUID() };
  await site.staff.post("api/jobs/run", { data: mail });
  await writeFile(config, (await readFile(config, "utf8")) + "\n");
  // The Runtime drops connections while it restarts. Some of the emails can arrive twice.
  await expect(async () => {
    const inbox = await site.staff.post("api/email/testInbox", { data: "null" });
    const messages: { to: string }[] = await inbox.json();
    expect(new Set(messages.map(({ to }) => to)).size).toBe(150);
  }).toPass({ timeout: 30_000 });
});
