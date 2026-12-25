// The package `pakshi` makes the reference out of its types. This puts it beside the other pages.
import { readFile, writeFile } from "node:fs/promises";

const text = await readFile("node_modules/pakshi/dist/docs/reference.md", "utf8");
const page = text.replace(
  /^# (.+)\n\n(.+)\n/u,
  (_, title: string, description: string) =>
    `---\ntitle: "${title}"\ndescription: "${description}"\n---\n`,
);
await writeFile("../../docs/reference.md", page);
