import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const guides = "../../docs";
const output = "dist/docs";

await mkdir(output, { recursive: true });
for (const file of await readdir(guides)) {
  if (!file.endsWith(".mdx")) continue;
  const source = await readFile(join(guides, file), "utf8");
  const [, title, description, body] =
    /^---\ntitle: "(.+)"\ndescription: "(.+)"\n---\n([\s\S]+)$/u.exec(source) ?? [];
  if (!title || !description || !body)
    throw new Error(`Check the title and description in ${file}.`);
  const page = `# ${title}\n\n${description}\n\n${body.trim()}\n`.replaceAll(
    /\]\(\.\/([\w-]+)\.mdx/gu,
    "](./$1.md",
  );
  await writeFile(join(output, file.replace(".mdx", ".md")), page);
  if (file === "what-to-use.mdx")
    await writeFile("dist/llms.txt", page.replaceAll("](./", "](./docs/"));
}

await copyFile("node_modules/@pakshi/cli/dist/texts.json", join(output, "texts.json"));
