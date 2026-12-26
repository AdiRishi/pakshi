import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { TextFile } from "@repo/definition/texts";

/** The Runtime Worker of this version of Pakshi. The build puts it beside this file. */
export const runtimeWorker = () =>
  readFile(fileURLToPath(new URL("./runtime-worker.js", import.meta.url)), "utf8");

/** Every text that visitors read, in English. */
export const textsOfRuntime = async (): Promise<TextFile> =>
  JSON.parse(await readFile(new URL("./texts.json", import.meta.url), "utf8"));

/** The folder with Studio, which the build puts there as well. */
export const studioFiles = () => fileURLToPath(new URL("./studio-files", import.meta.url));
