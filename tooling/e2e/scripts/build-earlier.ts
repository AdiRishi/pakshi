import { join } from "node:path";

import { siteFormat } from "@repo/definition";
import { commandVersion } from "@repo/definition/hosting";
import { build } from "vite";

/*
 * Keeps the site and the command of `earlier/` as they are today, each in one file and with all of
 * Pakshi that they use. Run it when `siteFormat` or `commandVersion` has become another one. Delete the
 * files of the numbers that nobody promises any more.
 */
const folder = join(import.meta.dirname, "../earlier");

for (const [name, number] of [
  ["site", siteFormat],
  ["command", commandVersion],
] as const)
  await build({
    configFile: false,
    logLevel: "error",
    root: folder,
    ssr: { noExternal: true },
    build: {
      ssr: join(folder, `${name}.ts`),
      outDir: "built",
      emptyOutDir: false,
      minify: true,
      rolldownOptions: { output: { entryFileNames: `${name}-${number}.js`, codeSplitting: false } },
    },
  });
