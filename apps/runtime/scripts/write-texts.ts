// Lists all texts that visitors read, in English, for whoever builds a site or writes its own texts.
import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";

import { textsOfVisitors } from "@repo/definition/texts";

const workspace = new URL("../../../", import.meta.url);

for (const folder of ["modules/", "packages/"])
  for (const name of await readdir(new URL(folder, workspace))) {
    const texts = new URL(`${folder}${name}/dist/texts/index.js`, workspace);
    // They are known once the file has run.
    if (existsSync(texts)) await import(texts.href);
  }
await writeFile("dist/texts.json", `${JSON.stringify(textsOfVisitors(), null, 2)}\n`);
