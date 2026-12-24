import { glob, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const docs = join(import.meta.dirname, "../../../docs");
const output = join(import.meta.dirname, "../.examples");

/** Keeps the examples marked `check`, each as a function on the same lines as in the page. */
function examples(page: string) {
  let kind: "checked" | "other" | undefined;
  return page.split("\n").map((line, index) => {
    if (!line.startsWith("```")) return kind === "checked" ? line : "";
    const opened = kind;
    if (opened) kind = undefined;
    else kind = /^```ts\s(?:.*\s)?check$/u.test(line) ? "checked" : "other";
    if (opened === "checked") return "}";
    return kind === "checked" ? `export async function example${index + 1}() {` : "";
  });
}

await rm(output, { recursive: true, force: true });
await mkdir(output);
for await (const page of glob("**/*.mdx", { cwd: docs })) {
  const lines = examples(await readFile(join(docs, page), "utf8"));
  if (lines.some(Boolean))
    await writeFile(join(output, page.replaceAll("/", "-") + ".ts"), lines.join("\n"));
}
