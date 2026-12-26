import { expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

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
const says = (version: string) =>
  `// Copied from pakshi ${version}. Keep this line, because an update reads it.\n`;

/** A site with a version of `pakshi` that has these blocks. */
async function openSite() {
  const folder = await openFolder();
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

it("copies a block, and brings a later correction into the copy that the site has changed", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/admin.css", "p {}\n");
  const fonts =
    "@import url(https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap);";
  await write("src/styles/site.css", `${fonts}\nbody {}\n`);
  await write("src/routes/__root.tsx", 'import css from "../styles/site.css?url";\n');
  expect((await pakshi("add", "header")).code).toBe(0);
  expect(await read("src/blocks/header.tsx")).toBe(says("1.9.0") + header);
  expect(await read("src/styles/site.css")).toBe(
    `${fonts}\n@import "../blocks/header.css";\nbody {}\n`,
  );

  const theirs = `import "./own";\n${header.replace("Sign in", "Come in")}`;
  await write("src/blocks/header.tsx", says("1.9.0") + theirs);
  await install("1.10.0", newer);
  expect((await pakshi("doctor")).stdout).toContain("an update joins both");
  expect((await pakshi("update")).code).toBe(0);
  expect(await read("src/blocks/header.tsx")).toBe(
    `${says("1.10.0")}import "./own";\n${newer["header.tsx"].replace("Sign in", "Come in")}`,
  );
  expect((await pakshi("doctor")).stdout).toContain("have everything");
});

it("takes no correction out again where an older pakshi is installed", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/styles.css", "");
  await pakshi("add", "header");
  await install("1.10.0", newer);
  await pakshi("update");
  const updated = await read("src/blocks/header.tsx");
  await install("1.9.0", files);
  for (const command of ["doctor", "update"] as const)
    expect((await pakshi(command)).stderr).toContain("Run `npm install` first");
  expect(await read("src/blocks/header.tsx")).toBe(updated);
});

it("follows a site that has moved its blocks, and names what isn't where the record says", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/styles.css", "");
  await pakshi("add", "header");
  const record = await read("pakshi.blocks.json");
  for (const name of Object.keys(files))
    await write(`src/ui/${name}`, await read(`src/blocks/${name}`));
  await write("pakshi.blocks.json", record.replaceAll("src/blocks/", "src/ui/"));
  await install("1.10.0", { ...newer, "menu.tsx": "export const menu = 1;\n" });
  await pakshi("update");
  expect(await read("src/ui/menu.tsx")).toContain("menu = 1");

  await write(
    "pakshi.blocks.json",
    (await read("pakshi.blocks.json")).replace("src/ui/h", "src/h"),
  );
  const { stdout } = await pakshi("doctor");
  expect(stdout).toContain("isn't there. If you moved it");
  // It took the newer record in a merge, and the older file.
  await write(
    "pakshi.blocks.json",
    (await read("pakshi.blocks.json")).replace("src/h", "src/ui/h"),
  );
  for (const name of ["header.tsx", "header.css"])
    await write(`src/ui/${name}`, await read(`src/blocks/${name}`));
  expect((await pakshi("doctor")).stdout).toContain("is older than pakshi.blocks.json says");
});

it("marks the lines that both changed, and goes on once somebody has decided them", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/styles.css", "");
  await pakshi("add", "header");
  const mine = says("1.9.0") + header.replace("Sign in", "Come in");
  await write("src/blocks/header.tsx", mine);
  await install("1.10.0", { ...files, "header.tsx": header.replace("Sign in", "Log in") });
  expect((await pakshi("update")).stdout).toContain("in one place");
  const marked = await read("src/blocks/header.tsx");
  expect(marked).toContain('<<<<<<< yours\n  const label = "Come in";\n=======\n');
  for (const left of [marked, marked.replace("<<<<<<< yours", "<<<<<<< HEAD")]) {
    await write("src/blocks/header.tsx", left);
    expect((await pakshi("update")).stderr).toContain("src/blocks/header.tsx still has places");
    expect(await read("src/blocks/header.tsx")).toBe(left);
  }
  await write("src/blocks/header.tsx", mine);
  expect((await pakshi("update")).stdout).toContain("have everything");
});

it("puts the styles below the classes of a site with Tailwind", async () => {
  const { pakshi, read, write } = await openSite();
  const own = '/* @import "tailwindcss"; */\r\n@import "tailwindcss" prefix(tw);\r\n@theme {}\r\n';
  await write("src/a.css", '/* @import "tailwindcss"; */\n');
  await write("src/styles.css", own);
  await pakshi("add", "header");
  expect(await read("src/styles.css")).toBe(
    own.replace("prefix(tw);", 'prefix(tw);\r\n@import "./blocks/header.css" layer(components);'),
  );
});

it("copies nothing over a file of the site, and nothing into a site without a stylesheet", async () => {
  const { pakshi, read, write } = await openSite();
  expect((await pakshi("add", "header")).stderr).toContain("Make src/styles.css");
  await write("src/styles.css", "body {}\n");
  await write("src/blocks/parts.ts", "mine");
  expect((await pakshi("add", "header")).stderr).toContain("src/blocks/parts.ts");
  expect(await read("src/blocks/parts.ts")).toBe("mine");
  expect(await read("src/styles.css")).toBe("body {}\n");
  await expect(read("src/blocks/header.tsx")).rejects.toThrow("ENOENT");
});
