import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const built = await readFile(
  new URL("../../../apps/studio/dist/index.html", import.meta.url),
  "utf8",
);
// HTML parsing replaces raw nulls in minified string literals, breaking the CSP hash.
const html = built.replaceAll("\0", "\\x00").replaceAll(/\r\n?/gu, "\n");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gu)];
const source = scripts[0]?.[1];
if (scripts.length !== 1 || !source) throw new Error("Studio needs one inline module.");
const hash = createHash("sha256").update(source).digest("base64");
await writeFile(
  "dist/files.js",
  `export const html = ${JSON.stringify(html)};
export const scriptHash = "sha256-${hash}";
`,
);
