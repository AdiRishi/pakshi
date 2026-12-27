import { mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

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

export default { fetch: greet, async scheduled() {} } satisfies ExportedHandler;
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

async function openApp(files: { readonly [path: string]: string }) {
  const folder = await openFolder();
  for (const [path, code] of Object.entries(files)) await folder.write(path, code);
  const cf = dirname(fileURLToPath(import.meta.resolve("cf/package.json")));
  await mkdir(join(folder.path, "node_modules"));
  await symlink(cf, join(folder.path, "node_modules/cf"));
  await symlink(
    join(import.meta.dirname, "../node_modules/@cloudflare"),
    join(folder.path, "node_modules/@cloudflare"),
  );
  return folder;
}

it("adds Pakshi to an app without changing its files, and says what is left to do", async () => {
  const { pakshi, read } = await openApp(app);
  const { code, stdout } = await pakshi("add");
  expect(code).toBe(0);
  for (const [path, before] of Object.entries(app)) expect(await read(path)).toBe(before);
  expect(JSON.parse(await read("pakshi.json"))).toEqual({
    account: "a".repeat(32),
    name: "orchard",
    address: "https://www.orchard.example",
    ownTool: true,
  });
  expect(await read("src/pakshi.gen.ts")).not.toContain("handlers/greet");
  for (const change of ["plugins: [pakshi(), ...]", binding, imported, "nodejs_compat"])
    expect(stdout).toContain(change);
  expect(stdout).toContain(
    "export default withPakshi({ fetch: greet, async scheduled() {} } satisfies ExportedHandler);",
  );
});

it("reports a missing site and inactive plugins in both check outputs even with the right binding", async () => {
  const { pakshi } = await openApp({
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

it("keeps config output separate from a JSON error when loading the Worker fails", async () => {
  const { pakshi } = await openApp({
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

it("refuses a binding to a named export on the correct Runtime", async () => {
  const { pakshi } = await openApp({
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

it("flags an unregistered handler and a commented-out wrapper", async () => {
  const { pakshi, write } = await openApp({
    ...app,
    "src/server/main.ts": `// withPakshi()\n${main}`,
  });
  await pakshi("add");
  // Nobody would hear why the emails of such a file never go out.
  await write(
    "src/handlers/emails.ts",
    'import { school } from "../school";\n\nschool.on("form.submitted", {});\n',
  );
  const { stdout } = await pakshi("check");
  expect(stdout).toContain("Pakshi doesn't load src/handlers/emails.ts");
  expect(stdout).toContain(imported);
});

it("distinguishes aliases for the Pakshi site from aliases for the app's site configuration", async () => {
  const { pakshi, read } = await openApp({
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

it("keeps the Worker handler types in the example printed by add", async () => {
  const { pakshi } = await openApp({
    ...app,
    "src/server/main.ts": `export default {
  fetch(request, env) {
    return new Response(env.GREETING + request.url);
  },
} satisfies ExportedHandler<Env>;`,
  });
  const { code, stdout } = await pakshi("add");
  expect(code).toBe(0);
  expect(stdout).toContain("} satisfies ExportedHandler<Env>);");
});

it("refuses an app that isn't on Cloudflare, and writes nothing", async () => {
  const { pakshi, read } = await openApp({ "package.json": app["package.json"] });
  const { code, stderr } = await pakshi("add");
  expect(code).toBe(1);
  expect(stderr).toContain("Pakshi runs in apps on Cloudflare Workers only");
  await expect(read("src/site.ts")).rejects.toThrow("ENOENT");
});
