import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { deployment } from "./deployment.ts";

const { base, site } = deployment;
const markdown = new Map<string, string>();
const files = ["llms.txt", "llms-full.txt"];
for (const source of await readdir("../../docs")) {
  if (!source.endsWith(".mdx")) continue;
  const name = basename(source, ".mdx");
  const route = name === "index" ? base : `${base}/${name}`;
  const page = `${name}.md`;
  const url = `${site}${base}/${page}`;
  markdown.set(route, url);
  markdown.set(site + route, url);
  files.push(page, source);
}

for (const file of files) {
  const path = join("dist", file);
  const source = await readFile(path, "utf8");
  const linked = source.replaceAll(/\]\(([^)#\s]+)(?=[)#])/gu, (link, target: string) => {
    const url = markdown.get(target);
    return url ? `](${url}` : link;
  });
  if (file === "llms.txt") {
    for (const url of new Set(markdown.values()))
      if (!linked.includes(`](${url})`)) throw new Error(`Missing guide in llms.txt: ${url}`);
  }
  if (linked !== source) await writeFile(path, linked);
}
