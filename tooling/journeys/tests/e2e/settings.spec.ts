import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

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

test("a developer gives a site its own provider key, and its pages, jobs, actions and workflows use it", async ({
  createSite,
  page,
}) => {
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
  await edit("cloudflare.config.ts", (source) =>
    source.replace(
      "env: {",
      `env: {
        PAKSHI_SITE_SMS_KEY: bindings.secret(),
        PAKSHI_SITE_SMS_URL: bindings.secret(),
        PAKSHI_SITE_SMS_ON: bindings.secret(),`,
    ),
  );
  const key = "clinic-key-3f9a";
  await writeFile(
    join(cwd, ".dev.vars"),
    `PAKSHI_SITE_SMS_KEY=${key}\nPAKSHI_SITE_SMS_URL=${sms.url}\nPAKSHI_SITE_SMS_ON=true\n`,
  );
  await run("pnpm", ["build"], { cwd });
  await using site = await launch(cwd, "--built");
  await page.goto(site.site);
  await expect(page.getByRole("heading", { name: "Services" })).toBeVisible();
  await site.staff.post("api/jobs/run", {
    data: { module: "site", name: "reminders", id: crypto.randomUUID() },
  });
  await site.staff.post("api/data/texts.run.send", {
    data: { input: {}, key: crypto.randomUUID() },
  });
  await expect
    .poll(() => new Set(sms.texts))
    .toEqual(
      new Set(["page", "job", "action", "workflow"].map((from) => `/sms/${from} Bearer ${key}`)),
    );
});
