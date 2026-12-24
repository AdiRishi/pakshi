import { readFile, writeFile } from "node:fs/promises";

const guides = new URL("../../../docs/guide/", import.meta.url);
const site = "https://adirishi.github.io/pakshi";

/** In the terminal, the command that prints a page follows the words of the link to it. */
function printed(body: string) {
  return (
    body
      // Notes for whoever edits the page. The website leaves them out too.
      .replaceAll(/^\{\/\*.*?\*\/\}\n\n/gmsu, "")
      .replaceAll(
        /\[([^[\]\n]+)\]\(\/guide\/([a-z-]+)(?:#[^)]*)?\)/gu,
        "$1 (`pnpm exec pakshi docs $2`)",
      )
      .replaceAll(/\[([^[\]\n]+)\]\(#[^)]*\)/gu, "$1")
      .replaceAll(/\]\((\/[^)]*)\)/gu, `](${site}$1)`)
  );
}

async function guide(topic: string) {
  const page = await readFile(new URL(topic + ".mdx", guides), "utf8");
  const [, title, description, body] =
    /^---\ntitle: "(.+)"\ndescription: "(.+)"\n---\n(.*)$/su.exec(page) ?? [];
  if (!title || !description || !body)
    throw new Error(`docs/guide/${topic}.mdx needs a title, a description and a body.`);
  return { topic, title, description, body: printed(body.trim()) };
}

export type Guide = Awaited<ReturnType<typeof guide>>;

const meta = await readFile(new URL("meta.ts", guides), "utf8");
const topics = [...(/pages: \[(.*?)\]/su.exec(meta)?.[1] ?? "").matchAll(/"([a-z-]+)"/gu)];
const pages = await Promise.all(topics.flatMap(([, topic]) => (topic ? [guide(topic)] : [])));
await writeFile("dist/guides.json", JSON.stringify(pages));
