import { mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { openFolder, type OnFinish } from "../run-command.ts";

const config = (more: string) => `
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  accountId: "${"a".repeat(32)}",
  worker: {
    name: "orchard",
    entrypoint: "./src/server/main.ts",
    compatibilityDate: "2026-12-01",
    domains: ["www.orchard.example"],
    env: { GREETING: bindings.text("Hello"), ${more} },
    ${more ? 'compatibilityFlags: ["nodejs_compat"],' : ""}
  },
});
`;
const main = `import { greet } from "../handlers/greet";

export default { fetch: greet, async scheduled() {} } satisfies ExportedHandler<Env>;
`;
const manifest = { type: "module", dependencies: { pakshi: "1.0.0" } };
const binding = 'PAKSHI: bindings.worker({ worker: "orchard-runtime", props: { door: "site" } }),';
const imported = 'import { withPakshi } from "../pakshi.gen";';
const app = {
  "package.json": JSON.stringify(manifest),
  "vite.config.ts": `import { cloudflare } from "@cloudflare/vite-plugin";
export default { plugins: [cloudflare()] };`,
  "cloudflare.config.ts": config(""),
  "src/server/main.ts": main,
  // The app's own, in a folder with a name that Pakshi uses too.
  "src/handlers/greet.ts": 'export const greet = () => new Response("Hello");\n',
};

async function openApp(onTestFinished: OnFinish, files: { readonly [path: string]: string }) {
  const folder = await openFolder(onTestFinished);
  for (const [path, code] of Object.entries(files)) await folder.write(path, code);
  const cf = dirname(fileURLToPath(import.meta.resolve("cf/package.json")));
  await mkdir(join(folder.path, "node_modules"));
  await symlink(cf, join(folder.path, "node_modules/cf"));
  await symlink(
    join(import.meta.dirname, "../../node_modules/@cloudflare"),
    join(folder.path, "node_modules/@cloudflare"),
  );
  return folder;
}

it("adds Pakshi to an app without changing its files, and says what is left to do", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write } = await openApp(onTestFinished, app);
  const { code, stdout } = await pakshi("add");
  expect(code).toBe(0);
  for (const [path, before] of Object.entries(app)) expect(await read(path)).toBe(before);
  expect(JSON.parse(await read("pakshi.json"))).toEqual({
    account: "a".repeat(32),
    name: "orchard",
    address: "https://www.orchard.example",
    ownTool: true,
  });
  const custom = (await read("src/site.ts")).replace("orchard", "Orchard Nursery");
  await write("src/site.ts", custom);
  const retry = await pakshi("add", "--json");
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout)).toMatchObject({
    written: [],
    generated: { file: "src/pakshi.gen.ts", status: "unchanged" },
  });
  expect(await read("src/site.ts")).toContain("Orchard Nursery");
  expect(await read("src/server/main.ts")).toBe(main);
  expect(await read("src/pakshi.gen.ts")).not.toContain("handlers/greet");
  for (const change of ["plugins: [pakshi(), ...]", binding, imported, "nodejs_compat"])
    expect(stdout).toContain(change);
  expect(stdout).toContain(
    "export default withPakshi({ fetch: greet, async scheduled() {} } satisfies ExportedHandler<Env>);",
  );
});

it("reports a refreshed wrapper when a handler is added after setup", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write } = await openApp(onTestFinished, app);
  const first = await pakshi("add", "--json");
  expect(JSON.parse(first.stdout)).toMatchObject({
    generated: { file: "src/pakshi.gen.ts", status: "created" },
  });
  await write(
    "src/handlers/mail.ts",
    'import { site } from "../site";\nsite.on("form.submitted", {});',
  );
  const retry = await pakshi("add", "--json");
  expect(JSON.parse(retry.stdout)).toMatchObject({
    written: ["src/pakshi.gen.ts"],
    generated: { file: "src/pakshi.gen.ts", status: "refreshed" },
  });
  expect(await read("src/pakshi.gen.ts")).toContain('"./handlers/mail"');
  expect((await pakshi("generate")).stdout).toContain("src/pakshi.gen.ts is up to date");
});

it("refuses setup before writing files if the app owns the wrapper path", async ({
  onTestFinished,
}) => {
  const original = "export const title = 'Orchard';";
  const { pakshi, read } = await openApp(onTestFinished, { ...app, "src/pakshi.gen.ts": original });
  const { code, stderr } = await pakshi("add");
  expect(code).toBe(1);
  expect(stderr).toContain("src/pakshi.gen.ts");
  expect(await read("src/pakshi.gen.ts")).toBe(original);
  for (const file of ["src/site.ts", "pakshi.json"])
    await expect(read(file)).rejects.toThrow("ENOENT");
});

it("reports the missing site instead of claiming to have generated a wrapper", async ({
  onTestFinished,
}) => {
  const { pakshi, read } = await openApp(onTestFinished, app);
  const { code, stderr } = await pakshi("generate");
  expect(code).toBe(1);
  expect(stderr).toContain("src/site.ts");
  await expect(read("src/pakshi.gen.ts")).rejects.toThrow("ENOENT");
});

it("keeps a hand-written Pakshi integration when asked to generate a wrapper", async ({
  onTestFinished,
}) => {
  const original =
    'import { joinApp } from "pakshi/app";\nimport { site } from "./site";\nexport const { withPakshi } = joinApp({ site });';
  const { pakshi, read } = await openApp(onTestFinished, {
    ...app,
    "src/site.ts": 'import { defineSite } from "pakshi"; export const site = defineSite({});',
    "src/pakshi.gen.ts": original,
  });
  const { code, stdout } = await pakshi("generate", "--json");
  expect(code).toBe(1);
  expect(JSON.parse(stdout)).toMatchObject({
    error: { message: expect.stringContaining("src/pakshi.gen.ts") },
  });
  expect(await read("src/pakshi.gen.ts")).toBe(original);
});

it("reports a missing site and inactive plugins in both check outputs even with the right binding", async ({
  onTestFinished,
}) => {
  const { pakshi } = await openApp(onTestFinished, {
    ...app,
    "cloudflare.config.ts": config(binding),
    "pakshi.json": JSON.stringify({ name: "orchard", ownTool: true }),
    "src/server/main.ts": `${imported}\nexport default withPakshi({ fetch: () => new Response() });`,
    "vite.config.ts": "export default { plugins: [/* pakshi(), cloudflare() */] };",
    ".gitignore": ".pakshi/\n",
  });
  const human = await pakshi("check");
  const json = await pakshi("check", "--json");
  expect(human.code).toBe(1);
  expect(json.code).toBe(1);
  const { problems, nextStep }: { problems: { file: string; says: string }[]; nextStep: string } =
    JSON.parse(json.stdout);
  expect(human.stdout).toContain(nextStep);
  expect(JSON.parse(json.stdout)).toMatchObject({
    status: "failed",
    smokeTested: false,
    mode: "vite",
    nextStep: expect.stringContaining("pakshi check"),
  });
  expect(problems).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ file: "src/site.ts" }),
      expect.objectContaining({ file: "vite.config.ts", says: expect.stringContaining("Pakshi") }),
      expect.objectContaining({
        file: "vite.config.ts",
        says: expect.stringContaining("Cloudflare"),
      }),
    ]),
  );
  for (const { says } of problems) expect(human.stdout).toContain(says);
});

it("keeps config output separate from a JSON error when loading the Worker fails", async ({
  onTestFinished,
}) => {
  const { pakshi } = await openApp(onTestFinished, {
    ...app,
    "cloudflare.config.ts":
      'console.log("Worker settings"); throw new Error("Missing radio settings");',
  });
  const { code, stdout, stderr } = await pakshi("check", "--json");
  expect(code).toBe(1);
  expect(stderr).toContain("Worker settings");
  expect(JSON.parse(stdout)).toMatchObject({
    error: { message: expect.stringContaining("Missing radio settings") },
  });
});

it("refuses a binding to a named export on the correct Runtime", async ({ onTestFinished }) => {
  const { pakshi } = await openApp(onTestFinished, {
    ...app,
    "cloudflare.config.ts": config(
      'PAKSHI: bindings.worker({ worker: "orchard-runtime", props: { door: "site" }, exportName: "Archive" }),',
    ),
  });
  const { stdout } = await pakshi("check", "--json");
  expect(JSON.parse(stdout).problems).toContainEqual(
    expect.objectContaining({
      file: "cloudflare.config.ts",
      change: expect.stringContaining(binding),
    }),
  );
});

it("flags an unregistered handler and a wrapper imported but never called", async ({
  onTestFinished,
}) => {
  const { pakshi, write } = await openApp(onTestFinished, {
    ...app,
    "src/server/main.ts": `${imported}\n// withPakshi()\n${main}`,
  });
  await pakshi("add");
  // Nobody would hear why the emails of such a file never go out.
  await write(
    "src/handlers/emails.ts",
    'import { school } from "../school";\n\nschool.on("form.submitted", {});\n',
  );
  const { stdout } = await pakshi("check");
  expect(stdout).toContain("Pakshi doesn't load src/handlers/emails.ts");
  expect(stdout).toContain("export default withPakshi(");
});

it("distinguishes aliases for the Pakshi site from aliases for the app's site configuration", async ({
  onTestFinished,
}) => {
  const { pakshi, read } = await openApp(onTestFinished, {
    ...app,
    "package.json": JSON.stringify({
      ...manifest,
      imports: { "#config/*": "./src/config/*.ts" },
    }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
    "src/config/site.ts": 'export const label = "Orchard";',
    "src/handlers/title.ts": 'import { label } from "#config/site";\ndocument.title = label;',
    "src/handlers/menu.ts": 'import { label } from "@/config/site";\ndocument.body.append(label);',
    "src/handlers/emails.ts": 'import { site } from "@/site";\nsite.on("form.submitted", {});',
  });
  expect((await pakshi("add")).code).toBe(0);
  const generated = await read("src/pakshi.gen.ts");
  expect(generated).toContain('"./handlers/emails"');
  expect(generated).not.toContain("handlers/title");
  expect(generated).not.toContain("handlers/menu");
});

it("loads nested handlers without registering their tests or the app's browser code", async ({
  onTestFinished,
}) => {
  const { pakshi, read } = await openApp(onTestFinished, {
    ...app,
    "src/handlers/news/mail.mts": `
import { site } from "../../site";
site.job("mail", { cron: "0 8 * * *", run: async () => {} });
`,
    "src/handlers/news/mail.test.ts": 'import { site } from "../../site";',
    "src/handlers/news/title.ts": 'document.title = "Orchard";',
  });
  expect((await pakshi("add")).code).toBe(0);
  const wrapper = await read("src/pakshi.gen.ts");
  expect(wrapper).toContain('"./handlers/news/mail.mjs"');
  expect(wrapper).not.toContain("mail.test");
  expect(wrapper).not.toContain("news/title");
});

it("refuses an app that isn't on Cloudflare, and writes nothing", async ({ onTestFinished }) => {
  const { pakshi, read } = await openApp(onTestFinished, { "package.json": app["package.json"] });
  const { code, stderr } = await pakshi("add");
  expect(code).toBe(1);
  expect(stderr).toContain("Pakshi runs in apps on Cloudflare Workers only");
  for (const file of ["src/site.ts", "src/pakshi.gen.ts", "pakshi.json"])
    await expect(read(file)).rejects.toThrow("ENOENT");
});

it("warns when an app's Worker would run without Temporal", async ({ onTestFinished }) => {
  const { pakshi } = await openApp(onTestFinished, {
    ...app,
    "cloudflare.config.ts": config(binding).replace("2026-12-01", "2026-11-30"),
  });
  expect((await pakshi("add")).stdout).toContain("Pakshi needs Temporal");
});
