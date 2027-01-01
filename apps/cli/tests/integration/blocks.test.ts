import { rename, unlink } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { openFolder, type OnFinish } from "../run-command.ts";

const lines = (...all: readonly string[]) => `${all.join("\n")}\n`;
const header = lines(
  'import { quiet } from "./parts";',
  "",
  "export function Header() {",
  '  const label = "Sign in";',
  "  return (",
  "    <header>",
  "      <a href={signIn} className={quiet}>{label}</a>",
  "    </header>",
  "  );",
  "}",
);
const parts = lines('export const quiet = "rounded-lg";');
const files = { "header.tsx": header, "parts.ts": parts, "header.css": ".rounded-lg {}\n" };
/** A site with a version of `pakshi` that has these blocks. */
async function openSite(onTestFinished: OnFinish) {
  const folder = await openFolder(onTestFinished);
  const install = async (version: string, shipped: Readonly<Record<string, string>>) => {
    const manifest = { name: "pakshi", version, type: "module", exports: "./index.js" };
    const about = { header: { says: "The top.", files: Object.keys(shipped) } };
    const installed = "node_modules/pakshi";
    await folder.write(`${installed}/package.json`, JSON.stringify(manifest));
    await folder.write(`${installed}/index.js`, "");
    await folder.write(`${installed}/blocks/blocks.json`, JSON.stringify(about));
    for (const [name, text] of Object.entries(shipped))
      await folder.write(`${installed}/blocks/${name}`, text);
  };
  const manifest = { dependencies: { pakshi: "^1.0.0" } };
  await folder.write("package.json", JSON.stringify(manifest));
  await install("1.9.0", files);
  return { ...folder, install };
}
const newer = { ...files, "header.tsx": header.replace("<header>", '<header className="b">') };

it("merges an upstream header correction with the site’s own import and sign-in label", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write, install } = await openSite(onTestFinished);
  await write("src/admin.css", "p {}\n");
  const fonts =
    "@import url(https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap);";
  await write("src/styles/site.css", `${fonts}\nbody {}\n`);
  await write("src/routes/__root.tsx", 'import css from "../styles/site.css?url";\n');
  expect((await pakshi("add", "header")).code).toBe(0);
  const copied = await read("src/blocks/header.tsx");
  expect(copied).toContain(header);
  expect(await read("src/styles/site.css")).toBe(
    `${fonts}\n@import "../blocks/header.css";\nbody {}\n`,
  );

  const mine = copied
    .replace("Sign in", "Come in")
    .replace("import { quiet }", 'import "./own";\nimport { quiet }');
  await write("src/blocks/header.tsx", mine);
  await install("1.10.0", newer);
  expect(JSON.parse((await pakshi("doctor", "--json")).stdout)).toMatchObject({
    newer: ["src/blocks/header.tsx"],
  });
  expect((await pakshi("update")).code).toBe(0);
  const merged = await read("src/blocks/header.tsx");
  expect(merged).toContain('import "./own";');
  expect(merged).toContain('const label = "Come in";');
  expect(merged).toContain('<header className="b">');
  expect(JSON.parse((await pakshi("doctor", "--json")).stdout)).toEqual({
    newer: [],
    gone: [],
    behind: [],
    marked: [],
    missing: [],
  });
});

it("preserves a corrected block when the installed package is older", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write, install } = await openSite(onTestFinished);
  await write("src/styles.css", "");
  await pakshi("add", "header");
  await install("1.10.0", newer);
  await pakshi("update");
  const updated = await read("src/blocks/header.tsx");
  await install("1.9.0", files);
  for (const command of ["doctor", "update"]) {
    const result = await pakshi(command, "--json");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      error: { code: "PakshiIsOlder", message: expect.stringContaining("npm install") },
    });
  }
  expect(await read("src/blocks/header.tsx")).toBe(updated);
});

async function movedBlocks(onTestFinished: OnFinish) {
  const site = await openSite(onTestFinished);
  await site.write("src/styles.css", "");
  expect((await site.pakshi("add", "header")).code).toBe(0);
  const record = await site.read("pakshi.blocks.json");
  await rename(join(site.path, "src/blocks"), join(site.path, "src/ui"));
  await site.write("pakshi.blocks.json", record.replaceAll("src/blocks/", "src/ui/"));
  return site;
}

it("adds dependencies beside moved blocks", async ({ onTestFinished }) => {
  const { pakshi, read, install } = await movedBlocks(onTestFinished);
  await install("1.10.0", { ...newer, "menu.tsx": "export const menu = 1;\n" });
  expect((await pakshi("update")).code).toBe(0);
  expect(await read("src/ui/menu.tsx")).toContain("menu = 1");
  expect(await read("src/ui/header.tsx")).toContain('<header className="b">');
  await expect(read("src/blocks/menu.tsx")).rejects.toThrow("ENOENT");
});

it("reports a deleted block without bringing it back on update", async ({ onTestFinished }) => {
  const { path, pakshi, read, install } = await movedBlocks(onTestFinished);
  const file = "src/ui/header.tsx";
  await unlink(join(path, file));
  await install("1.10.0", newer);
  const missing = await pakshi("doctor", "--json");
  expect(JSON.parse(missing.stdout)).toMatchObject({ gone: [file], behind: [] });
  expect((await pakshi("update")).code).toBe(0);
  await expect(read(file)).rejects.toThrow("ENOENT");
});

it("recovers a stale block after a merge with its own entry and keeps the newer blocks", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write, install } = await movedBlocks(onTestFinished);
  const file = "src/ui/header.tsx";
  const entries = async () => JSON.parse(await read("pakshi.blocks.json"));
  const before = await entries();
  const mine = (await read(file)).replace("Sign in", "Come in");
  await install("1.10.0", newer);
  expect((await pakshi("update")).code).toBe(0);
  await write(file, mine);
  expect(JSON.parse((await pakshi("doctor", "--json")).stdout)).toMatchObject({
    gone: [],
    behind: [file],
  });
  // A later version must not count the corrections of this one as something the site took out.
  const menu = (label: string) => ({ "menu.tsx": `export const menu = "${label}";\n` });
  await install("1.11.0", { ...newer, ...menu("Courses") });
  const updated = await pakshi("update", "--json");
  expect(JSON.parse(updated.stdout)).toMatchObject({
    behind: [file],
    added: ["src/ui/menu.tsx"],
  });
  expect(await read(file)).toBe(mine);

  const now = await entries();
  const recovered = { ...now, files: { ...now.files, [file]: before.files[file] } };
  await write("pakshi.blocks.json", JSON.stringify(recovered));
  await install("1.12.0", { ...newer, ...menu("Classes") });
  expect(await pakshi("update")).toMatchObject({ code: 0, stderr: "" });
  expect(await read("src/ui/menu.tsx")).toContain('"Classes"');
  const merged = await read(file);
  expect(merged).toContain('const label = "Come in";');
  expect(merged).toContain('<header className="b">');
  expect(JSON.parse((await pakshi("doctor", "--json")).stdout)).toMatchObject({
    behind: [],
    newer: [],
  });
});

it("marks the lines that both changed, and goes on once somebody has decided them", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write, install } = await openSite(onTestFinished);
  await write("src/styles.css", "");
  await pakshi("add", "header");
  const mine = (await read("src/blocks/header.tsx")).replace("Sign in", "Come in");
  await write("src/blocks/header.tsx", mine);
  await install("1.10.0", { ...files, "header.tsx": header.replace("Sign in", "Log in") });
  expect(JSON.parse((await pakshi("update", "--json")).stdout)).toMatchObject({
    updated: [{ path: "src/blocks/header.tsx", clashes: 1 }],
  });
  const marked = await read("src/blocks/header.tsx");
  expect(marked).toContain('<<<<<<< yours\n  const label = "Come in";\n=======\n');
  expect(marked).toContain('  const label = "Log in";\n>>>>>>> pakshi');
  for (const left of [marked, marked.replace("<<<<<<< yours", "<<<<<<< HEAD")]) {
    await write("src/blocks/header.tsx", left);
    expect((await pakshi("update")).stderr).toContain("src/blocks/header.tsx still has places");
    expect(await read("src/blocks/header.tsx")).toBe(left);
  }
  await write("src/blocks/header.tsx", mine);
  expect((await pakshi("update")).code).toBe(0);
  expect(await read("src/blocks/header.tsx")).toBe(mine);
});

it("puts the styles below the classes of a site with Tailwind", async ({ onTestFinished }) => {
  const { pakshi, read, write } = await openSite(onTestFinished);
  const own = '/* @import "tailwindcss"; */\r\n@import "tailwindcss" prefix(tw);\r\n@theme {}\r\n';
  await write("src/a.css", '/* @import "tailwindcss"; */\n');
  await write("src/styles.css", own);
  await pakshi("add", "header");
  expect(await read("src/styles.css")).toBe(
    own.replace("prefix(tw);", 'prefix(tw);\r\n@import "./blocks/header.css" layer(components);'),
  );
});

it("copies nothing over a file of the site, and nothing into a site without a stylesheet", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write } = await openSite(onTestFinished);
  expect((await pakshi("add", "header")).stderr).toContain("src/styles.css");
  await expect(read("src/blocks/header.tsx")).rejects.toThrow("ENOENT");
  await write("src/styles.css", "body {}\n");
  await write("src/blocks/parts.ts", "mine");
  expect((await pakshi("add", "header")).stderr).toContain("src/blocks/parts.ts");
  expect(await read("src/blocks/parts.ts")).toBe("mine");
  expect(await read("src/styles.css")).toBe("body {}\n");
  await expect(read("src/blocks/header.tsx")).rejects.toThrow("ENOENT");
});
