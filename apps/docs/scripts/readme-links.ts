import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");
const readme = await readFile(join(root, "README.md"), "utf8");

// Blume checks the links between the pages, and nothing outside of `docs`.
// A link with brackets of its own is in `<>`.
const links = [...readme.matchAll(/\]\((?:<([^>]+)>|([^()\s]+))\)/gu)].flatMap(
  ([, quoted, plain]) => {
    const link = quoted ?? plain;
    return link && !/^(?:https?:|#)/u.test(link) ? [link.replace(/#.*$/u, "")] : [];
  },
);
const missing: string[] = [];
for (const link of links) await access(join(root, link)).catch(() => missing.push(link));
if (missing.length) throw new Error(`README.md links to missing files: ${missing.join(", ")}`);
