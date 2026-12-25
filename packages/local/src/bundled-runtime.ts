import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** The Runtime Worker of this version of Pakshi. The build puts it beside this file. */
export const runtimeWorker = () =>
  readFile(fileURLToPath(new URL("./runtime-worker.js", import.meta.url)), "utf8");
