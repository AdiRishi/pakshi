import { execFile } from "node:child_process";
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { errors, expect } from "@playwright/test";

import { launch, test } from "../installed-site.ts";

const run = promisify(execFile);

/** Stands in for a clinic's text message provider and records who asked, with which key. */
async function provider() {
  const texts: string[] = [];
  const server = createServer((request, response) => {
    texts.push(`${request.url} ${request.headers.authorization}`);
    response.end("sent");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: A server that listens on a TCP port has this kind of address.
  const { port } = server.address() as AddressInfo;
  return {
    texts,
    url: `http://127.0.0.1:${port}/sms`,
    [Symbol.asyncDispose]: async () => void server.close(),
  };
}

async function filesWith(directory: string, value: string) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  const found = await Promise.all(
    files.map(async ({ parentPath, name }) => {
      const path = join(parentPath, name);
      return (await readFile(path)).includes(value) ? [path] : [];
    }),
  );
  return { searched: files.length, found: found.flat() };
}

const send = `import type { Client } from "pakshi";
import type config from "../pakshi.config.ts";

export async function text({ settings }: Pick<Client<typeof config>, "settings">, from: string) {
  if (!settings.SMS_ON) return;
  const sent = await fetch(settings.SMS_URL + "/" + from, {
    headers: { authorization: "Bearer " + settings.SMS_KEY },
  });
  if (!sent.ok) throw new Error("The provider refused the text.");
}
`;

/** Saves the settings again while Vite replaces its server, when Cloudflare's plugin is not watching. */
const savesWhileClosing = `{
  name: "saves-while-closing",
  async closeServer() {
    if (!existsSync("next.vars")) return;
    renameSync("next.vars", ".dev.vars");
    await new Promise((resolve) => setTimeout(resolve, 500));
  },
}`;

test("a clinic's own provider key works in server code and never leaves it", async ({
  createSite,
  page,
}) => {
  test.setTimeout(180_000);
  await using sms = await provider();
  const cwd = await createSite("texting-clinic");
  const edit = async (file: string, change: (source: string) => string) =>
    writeFile(join(cwd, file), change(await readFile(join(cwd, file), "utf8")));
  await writeFile(join(cwd, "src/sms.ts"), send);
  await edit("pakshi.config.ts", (source) =>
    source
      .replace(
        "import { defineSite }",
        'import { text } from "./src/sms.ts";\nimport { action, collection, defineSite, integer, schedule, workflow }',
      )
      .replace(
        "defineSite({",
        `defineSite({
          settings: { SMS_KEY: "text", SMS_URL: "url", SMS_ON: "boolean" },
          workflows: { reminder: workflow() },`,
      )
      .replace(
        "collections: {",
        "collections: { texts: collection({ fields: { sent: integer() } }),",
      )
      .replace(
        /\}\);\s*$/u,
        `}, [
          schedule({
            name: "reminders", cron: "0 9 * * *", timeZone: "Europe/London",
            async run({ site, deliveryId }) {
              await text(site, "job");
              await site.workflows.reminder.start(deliveryId, null);
            },
          }),
          action("texts", "send", {
            label: "Send", record: false,
            async run({ site }) { await text(site, "action"); return { status: "done" }; },
          }),
        ]);`,
      ),
  );
  await mkdir(join(cwd, "src/workflows"));
  await writeFile(
    join(cwd, "src/workflows/reminder.ts"),
    `import { defineWorkflow } from "pakshi/workflow";
     import { z } from "zod";
     import site from "../../pakshi.config.ts";
     import { text } from "../sms.ts";
     export default defineWorkflow({
       site, input: z.null(),
       async run({ step, site }) { await step.do("Text", () => text(site, "workflow")); },
     });`,
  );
  await edit("src/services.ts", (source) =>
    source
      .replace(/^/u, 'import { text } from "./sms.ts";\n')
      .replace(
        "({ context }) =>\n  Array.fromAsync(",
        '({ context }) =>\n  text(context.site, "page").then(() => Array.fromAsync(',
      )
      .replace(/,\n\);\s*$/u, "),\n);"),
  );
  await edit("src/worker.ts", (source) =>
    source
      .replace("{ createClient,", "{ createClient, runSiteCall, type SiteCall,")
      .replace(
        "override async fetch",
        "pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }\n  override async fetch",
      ),
  );
  await expect(run("pnpm", ["build"], { cwd })).rejects.toMatchObject({
    stderr: expect.stringContaining("PAKSHI_SITE_SMS_KEY: bindings.secret(),"),
  });
  await edit("cloudflare.config.ts", (source) =>
    source.replace(
      "env: {",
      `env: {
        PAKSHI_SITE_SMS_KEY: bindings.secret(),
        PAKSHI_SITE_SMS_URL: bindings.secret(),
        PAKSHI_SITE_SMS_ON: bindings.secret(),`,
    ),
  );
  // A check starts the site without the values, so a build server needs no keys.
  await run("pnpm", ["check"], { cwd });
  await expect(run("pnpm", ["exec", "pakshi", "dev"], { cwd })).rejects.toMatchObject({
    stderr: expect.stringMatching(/Set PAKSHI_SITE_SMS_KEY[\s\S]*\.dev\.vars/u),
  });

  const values = (key: string, file = ".dev.vars") =>
    writeFile(
      join(cwd, file),
      `PAKSHI_SITE_SMS_KEY=${key}\nPAKSHI_SITE_SMS_URL=${sms.url}\nPAKSHI_SITE_SMS_ON=true\n`,
    );
  const key = "clinic-key-3f9a";
  await values(key);
  await run("pnpm", ["build"], { cwd });
  const received = (from: string, used: string) => `/sms/${from} Bearer ${used}`;
  const job = () => ({
    data: { module: "site", name: "reminders", id: crypto.randomUUID() },
  });
  {
    await using site = await launch(cwd, "--built");
    await page.goto(site.site);
    await expect(page.getByRole("heading", { name: "Services" })).toBeVisible();
    await site.staff.post("api/jobs/run", job());
    await site.staff.post("api/data/texts.run.send", {
      data: { input: {}, key: crypto.randomUUID() },
    });
    await expect
      .poll(() => new Set(sms.texts))
      .toEqual(new Set(["page", "job", "action", "workflow"].map((from) => received(from, key))));
    expect((await page.content()).includes(key)).toBe(false);
  }
  const output = join(cwd, ".cloudflare/output/v1/workers/default");
  for (const directory of [
    join(output, "assets"),
    join(output, "bundle"),
    join(cwd, ".pakshi/builds"),
    // The Runtime's database and files, which a backup copies.
    join(cwd, ".pakshi/data"),
  ]) {
    const { searched, found } = await filesWith(directory, key);
    expect(searched, directory).toBeGreaterThan(0);
    expect(found).toEqual([]);
  }

  await edit("vite.config.ts", (source) =>
    source
      .replace(/^/u, 'import { existsSync, renameSync } from "node:fs";\n')
      .replace("plugins: [", `plugins: [${savesWhileClosing},`),
  );
  await using live = await launch(cwd);
  /** Runs the job until both texts use the key. A request without an answer fails the test at once. */
  async function usesKey(used: string) {
    const start = Date.now();
    const answers: string[] = [];
    const missing = () =>
      ["job", "workflow"].filter((from) => !sms.texts.includes(received(from, used)));
    while (missing().length) {
      const report = () => `The staff API answered:\n${answers.join("\n")}`;
      if (Date.now() - start > 20_000)
        throw new Error(`No text from the ${missing().join(" or ")} used ${used}. ${report()}`);
      const sent = Date.now();
      const answer = await live.staff
        .post("api/jobs/run", { ...job(), timeout: 5_000, failOnStatusCode: false })
        .then(
          (response) => String(response.status()),
          (error: Error) => {
            if (error instanceof errors.TimeoutError)
              throw new Error(`A staff request hung for 5 seconds. ${report()}`, { cause: error });
            return error.message.replace(/\n[^]*$/u, "");
          },
        );
      answers.push(
        `after ${sent - start} ms: ${answer}, in ${Date.now() - sent} ms, ${sms.texts.length} texts so far`,
      );
      await setTimeout(Math.min(answers.length * 200, 1_000));
    }
  }
  for (const rotated of ["clinic-key-77c2", "clinic-key-80d1", "clinic-key-91e4"]) {
    await values(rotated);
    await usesKey(rotated);
  }
  await values("clinic-key-c5d8", "next.vars");
  await values("clinic-key-b1a6");
  await usesKey("clinic-key-c5d8");
});
