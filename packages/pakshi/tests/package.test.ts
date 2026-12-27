import { execFile } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "..");

const site = `
import { defineSite, field, records } from "pakshi";
import { RichText } from "pakshi/react";
import { createSiteWorker } from "pakshi/worker";

export const site = defineSite({
  name: "x", timeZone: "Europe/London", languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});
export const read = () => site.system.data.notes.list({ where: { text: "a" }, limit: 5 });
const worker = createSiteWorker({ site, handler: { fetch: async () => Response.json(await read()) } });
const PAKSHI = { fetch: async () => Response.json({ ok: { items: [], nextCursor: null, total: null } }) };
const answer = await worker.fetch(new Request("https://x.example/"), { PAKSHI });
console.log(await answer.text(), typeof RichText);
`;

const staffApp = `
import { createStaffClient } from "pakshi/staff";

const staff = createStaffClient();
const { needsCode } = await staff.signIn("sign_in.start", { email: "tutor@example.org", password: "test" });
if (needsCode) await staff.signIn("sign_in.finish", { code: "123456" });
const { record } = await staff.call("records.open", { collection: "classes", id: "ceramics" });
const result = await staff.call("records.run_action", {
  collection: "classes", id: record.id, version: record.version,
  action: "attend", input: { student: "Aya" }, language: "en",
});
export const message: string | null = result.message;
// @ts-expect-error A button returns a message, not a list of records.
result.items;
// @ts-expect-error An existing record needs an ID.
await staff.call("records.open", { collection: "classes" });
// @ts-expect-error Only the CLI may import records.
await staff.call("import.open", { collection: "classes" });
// @ts-expect-error An authenticated operation cannot run through sign-in.
await staff.signIn("staff.me", {});
`;

const formPage = `
import { defineSite, field, form } from "pakshi";
import { Form } from "pakshi/react";
import { createSiteWorker } from "pakshi/worker";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const site = defineSite({
  name: "x", timeZone: "Europe/London", languages: ["en"],
  data: { enquiries: form({ fields: { name: field.text() } }) },
});
const show = () => renderToString(createElement(Form, { to: "enquiries", button: "Send", thanks: "Thanks", children: null }));
const worker = createSiteWorker({ site, handler: { fetch: async () => new Response(show()) } });
const PAKSHI = { fetch: async () => Response.json({ ok: {} }) };
const answer = await worker.fetch(new Request("https://x.example/"), { PAKSHI });
console.log(await answer.text());
`;

it("works outside this workspace, and names nothing that npm doesn't have", async () => {
  const neighbours = ["react", "@tanstack/react-router", "@types/node", "@types/react"];
  await using copy = await installPacked(here, neighbours);
  const { project, installed } = copy;

  expect(await namedPackages(installed)).toEqual([
    "@pakshi/cli",
    "@tanstack/react-router",
    "@tanstack/start-storage-context",
    "cloudflare:workers",
    "node:async_hooks",
    "node:crypto",
    "react",
  ]);
  const declarations = (await readdir(installed)).filter((file) => file.endsWith(".d.ts"));
  const texts = declarations.map((file) => readFile(join(installed, file), "utf8"));
  expect((await Promise.all(texts)).join("\n")).not.toContain("~effect/");

  const compilerOptions = {
    strict: true,
    exactOptionalPropertyTypes: true,
    module: "nodenext",
    target: "esnext",
    types: ["node"],
    noEmit: true,
  };
  await writeFile(join(project, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions }));
  await writeFile(join(project, "site.ts"), site);
  await writeFile(join(project, "staff.ts"), staffApp);
  await run(join(here, "node_modules/.bin/tsc"), ["-p", project]).catch(
    ({ stdout = "tsc didn't run." }: { stdout?: string }) => {
      throw new Error(stdout);
    },
  );
  const { stdout } = await run("node", ["site.ts"], { cwd: project });
  expect(stdout).toBe('{"items":[],"nextCursor":null} function\n');
}, 30_000);

it("renders a form on the server, where a Worker's build also takes files for browsers", async () => {
  await using copy = await installPacked(here, ["react", "react-dom", "@tanstack/react-router"]);
  await writeFile(join(copy.project, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(copy.project, "form.ts"), formPage);
  const conditions = ["--conditions=workerd", "--conditions=browser"];
  const { stdout } = await run("node", [...conditions, "form.ts"], { cwd: copy.project });
  expect(stdout).toContain('action="/pakshi/forms/enquiries"');
}, 30_000);
