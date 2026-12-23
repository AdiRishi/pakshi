import { readdir, readFile, writeFile } from "node:fs/promises";

import mime from "mime";

const root = new URL("../../../apps/studio/dist/", import.meta.url);
const entries: [string, { type: string; data: string }][] = [];
for (const path of (await readdir(root, { recursive: true })).sort()) {
  if (path !== "index.html" && !/^assets\/[\w.-]+\.(?:js|css|woff2?|svg|png)$/u.test(path))
    continue;
  const type = mime.getType(path);
  if (!type) throw new Error("Unsupported Studio asset " + path);
  const file = await readFile(new URL(path, root));
  entries.push([path, { type, data: file.toString("base64") }]);
}
if (!entries.some(([path]) => path === "index.html"))
  throw new Error("Build Studio before embedding it.");
await writeFile("dist/files.js", `export const assets = new Map(${JSON.stringify(entries)});\n`);
