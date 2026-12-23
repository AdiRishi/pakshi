import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export function rejectLinks(path: string) {
  if (realpathSync(path) !== resolve(path)) throw new Error(`Unexpected symbolic link in ${path}.`);
}
