import { execFile } from "node:child_process";
import { cp, mkdtempDisposable, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "../..");

it("ships the current SDK and guides without files left by a previous build", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "pakshi-release-"));
  const cwd = join(folder.path, "dist");
  await cp(join(here, "dist"), cwd, { recursive: true });
  await writeFile(join(cwd, "old-12345678.js"), "export const old = true;");
  await writeFile(join(cwd, "old-12345678.d.ts"), "export declare const old: true;");
  await writeFile(join(cwd, "docs/old.md"), "An obsolete guide");

  const { stdout } = await run("npm", ["pack", "--silent", "--pack-destination", folder.path], {
    cwd,
  });
  const archive = join(folder.path, stdout.trim());
  const { stdout: listing } = await run("tar", ["-tf", archive]);
  const files = listing.split("\n");
  expect(files).toContain("package/index.js");
  expect(files).toContain("package/index.d.ts");
  expect(files).toContain("package/docs/blocks.md");
  expect(files).toContain("package/blocks/blocks.json");
  expect(files).not.toContain("package/old-12345678.js");
  expect(files).not.toContain("package/old-12345678.d.ts");
  expect(files).not.toContain("package/docs/old.md");
});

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
import { createStaffClient, type ModuleActionReview } from "pakshi/staff";

const staff = createStaffClient();
const { needsCode } = await staff.signIn("sign_in.start", { email: "tutor@example.org", password: "test" });
if (needsCode) await staff.signIn("sign_in.finish", { code: "123456" });
const { record } = await staff.call("records.open", { collection: "classes", id: "ceramics" });
const result = await staff.call("records.run_action", {
  collection: "classes", id: record.id, version: record.version,
  action: "attend", input: { student: "Aya" }, language: "en",
});
export const message: string | null = result.message;
const page = "kiln-equipment/pickups";
export const tickets = await staff.pageQuery(page, "kiln-equipment.pickups", {});
const review: ModuleActionReview = await staff.reviewModuleAction(page, "kiln-equipment.collect", { reference: "A12" });
if (confirm(review.label + " " + JSON.stringify(review.input))) await staff.confirmModuleAction(review);
// @ts-expect-error The original request has no single-use confirmation.
await staff.confirmModuleAction({ page, call: review.call, input: review.input, label: review.label });
// @ts-expect-error The browser uses the staff origin and its session cookie.
createStaffClient({ send: fetch });
// @ts-expect-error Only Studio can request a role preview through its client.
createStaffClient({ asRole: () => "tutor" });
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

it("compiles a site and a staff app outside the workspace and renders the Worker form on the server", async () => {
  const neighbours = [
    "react",
    "react-dom",
    "@tanstack/react-router",
    "@types/node",
    "@types/react",
  ];
  await using copy = await installPacked(here, neighbours);
  const { project, installed } = copy;

  const manifest = JSON.parse(await readFile(join(installed, "package.json"), "utf8"));
  const declared = new Set([
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
  ]);
  expect(
    (await namedPackages(installed)).filter(
      (name) => !name.startsWith("node:") && name !== "cloudflare:workers" && !declared.has(name),
    ),
  ).toEqual([]);
  const declarations = (await readdir(installed)).filter((file) => file.endsWith(".d.ts"));
  const leaked = await Promise.all(
    declarations.map(async (file) => {
      const text = await readFile(join(installed, file), "utf8");
      return text.includes("~effect/") ? [file] : [];
    }),
  );
  expect(leaked.flat()).toEqual([]);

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
  expect(stdout.trim()).toBe('{"items":[],"nextCursor":null} function');
  await writeFile(join(project, "form.ts"), formPage);
  const conditions = ["--conditions=workerd", "--conditions=browser"];
  const { stdout: html } = await run("node", [...conditions, "form.ts"], { cwd: project });
  expect(html).toContain('action="/pakshi/forms/enquiries"');
}, 30_000);
