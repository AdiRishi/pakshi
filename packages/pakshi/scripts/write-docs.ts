// Puts the guides into the package, so that a coding agent reads those of the version it works with.
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { writeReference } from "./reference.ts";

const guides = "../../docs";
const output = "dist/docs";

interface Page {
  readonly title: string;
  readonly description: string;
  readonly body: string;
}

const inPlainMarkdown = ({ title, description, body }: Page) =>
  `# ${title}\n\n${description}\n\n${body.trim().replaceAll(/\]\(\.\/([\w-]+)\.mdx/gu, "](./$1.md")}\n`;

function readPage(text: string): Page {
  const [, title, description, body] =
    /^---\ntitle: "(.+)"\ndescription: "(.+)"\n---\n([\s\S]+)$/u.exec(text) ?? [];
  if (!title || !description || !body)
    throw new Error(`A page of the docs doesn't start with a title and a description:\n${text}`);
  return { title, description, body };
}

await mkdir(output, { recursive: true });
const files = (await readdir(guides)).filter((file) => file.endsWith(".mdx"));
await Promise.all(
  files.map(async (file) => {
    const page = readPage(await readFile(join(guides, file), "utf8"));
    await writeFile(join(output, file.replace(".mdx", ".md")), inPlainMarkdown(page));
  }),
);

const reference = {
  title: "Reference",
  description: "Every name in the SDK, made from the comments in its types.",
  body: writeReference(),
};
await writeFile(join(output, "reference.md"), inPlainMarkdown(reference));

// What a site can write itself, in `src/texts`.
await copyFile("node_modules/@pakshi/cli/dist/texts.json", join(output, "texts.json"));

const jobs = await readFile(join(output, "what-to-use.md"), "utf8");
const readme = await readFile("README.md", "utf8");
await writeFile(
  "dist/README.md",
  `${readme}\n${jobs.replace(/^# /u, "## ").replaceAll(/\n## /gu, "\n### ").replaceAll("](./", "](./docs/")}`,
);
