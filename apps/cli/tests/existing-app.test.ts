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
const app = {
  "package.json": JSON.stringify(manifest),
  "vite.config.ts": "export default { plugins: [cloudflare()] };\n",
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
  return folder;
}

it("adds Pakshi to an app without changing its files, and says what is left to do", async () => {
  const { pakshi, read, write } = await openApp(app);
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
  const binding =
    'PAKSHI: bindings.worker({ worker: "orchard-runtime", props: { door: "site" } }),';
  const imported = 'import { withPakshi } from "../pakshi.gen";';
  for (const change of ["plugins: [pakshi(), ...]", binding, imported, "nodejs_compat"])
    expect(stdout).toContain(change);
  expect((await pakshi("check")).code).toBe(1);

  await write("vite.config.ts", "export default { plugins: [pakshi(), cloudflare()] };\n");
  await write("cloudflare.config.ts", config(binding));
  const wrapped =
    "export default withPakshi({ fetch: greet, async scheduled() {} } satisfies ExportedHandler);";
  expect(stdout).toContain(wrapped);
  await write("src/server/main.ts", `${imported}\n${main.replace(/export default .*/u, wrapped)}`);
  await write(".gitignore", ".pakshi/\n");
  expect(await pakshi("check")).toMatchObject({ code: 0, stderr: "" });

  // Nobody would hear why the emails of such a file never go out.
  await write(
    "src/handlers/emails.ts",
    'import { school } from "../school";\n\nschool.on("form.submitted", {});\n',
  );
  expect((await pakshi("check")).stdout).toContain("Pakshi doesn't load src/handlers/emails.ts");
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
