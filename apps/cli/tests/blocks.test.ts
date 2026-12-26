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
const files = {
  "header.tsx": header,
  "parts.ts": parts,
  "tokens.css": "@theme default inline {}\n",
};
const own = lines('@import "tailwindcss";', "", "@theme {", "  --color-*: initial;", "}");

/** A site with a version of `pakshi` that has these blocks. */
async function openSite() {
  const folder = await openFolder();
  const install = async (shipped: Readonly<Record<string, string>>) => {
    const manifest = { name: "pakshi", version: "1.0.0", type: "module", exports: "./index.js" };
    const says = "The top of every page.";
    const about = { header: { says, files: Object.keys(shipped) } };
    const installed = "node_modules/pakshi";
    await folder.write(`${installed}/package.json`, JSON.stringify(manifest));
    await folder.write(`${installed}/index.js`, "");
    await folder.write(`${installed}/blocks/blocks.json`, JSON.stringify(about));
    for (const [name, text] of Object.entries(shipped))
      await folder.write(`${installed}/blocks/${name}`, text);
  };
  await folder.write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await install(files);
  return { ...folder, install };
}

it("copies a block, and brings a later correction into the copy that the site has changed", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/styles/site.css", own);
  expect((await pakshi("add", "header")).code).toBe(0);
  expect(await read("src/blocks/header.tsx")).toBe(header);
  // The names for colours come last, or the site would clear them.
  expect(await read("src/styles/site.css")).toBe(`${own}\n@import "../blocks/tokens.css";\n`);

  const theirs = header.replace("Sign in", "Come in");
  await write("src/blocks/header.tsx", theirs);
  const newer = header.replace("<header>", '<header className="border-b">');
  await install({ ...files, "header.tsx": newer, "menu.tsx": "export const menu = 1;\n" });
  expect((await pakshi("doctor")).stdout).toContain("an update joins both");
  expect(await read("src/blocks/header.tsx")).toBe(theirs);
  expect((await pakshi("update")).code).toBe(0);
  expect(await read("src/blocks/header.tsx")).toBe(newer.replace("Sign in", "Come in"));
  expect(await read("src/blocks/menu.tsx")).toContain("menu = 1");
  expect((await pakshi("doctor")).stdout).toContain("have everything");
});

it("marks the lines that both changed, and goes on once somebody has decided them", async () => {
  const { pakshi, read, write, install } = await openSite();
  await write("src/styles.css", own);
  await pakshi("add", "header");
  await write("src/blocks/header.tsx", header.replace("Sign in", "Come in"));
  await install({ ...files, "header.tsx": header.replace("Sign in", "Log in") });
  expect((await pakshi("update")).stdout).toContain("in one place");
  const marked = await read("src/blocks/header.tsx");
  expect(marked).toContain('<<<<<<< yours\n  const label = "Come in";\n=======\n');
  expect((await pakshi("update")).code).toBe(1);
  expect(await read("src/blocks/header.tsx")).toBe(marked);
  await write("src/blocks/header.tsx", header.replace("Sign in", "Come in"));
  expect((await pakshi("update")).stdout).toContain("have everything");
});

it("copies nothing over a file of the site, and nothing into a site without Tailwind", async () => {
  const { pakshi, read, write } = await openSite();
  expect((await pakshi("add", "header")).stderr).toContain("npm install tailwindcss");
  await write("src/styles.css", own);
  await write("src/blocks/parts.ts", "mine");
  expect((await pakshi("add", "header")).stderr).toContain("src/blocks/parts.ts");
  expect(await read("src/blocks/parts.ts")).toBe("mine");
  expect(await read("src/styles.css")).toBe(own);
  await expect(read("src/blocks/header.tsx")).rejects.toThrow("ENOENT");
});
