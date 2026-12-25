import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** Where Cloudflare's own tools look for the secrets of a Worker in development. */
export const secretsFile = ".dev.vars";

/** The secrets of the site in this folder, by name. */
export function readSecrets(root: string): ReadonlyMap<string, string> {
  const file = join(root, secretsFile);
  const values = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return new Map(
    Object.entries(values).flatMap(([name, value]) => (value ? [[name, value] as const] : [])),
  );
}
