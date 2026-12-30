import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** Settings read by Vite. The command checks the full project configuration. */
interface OwnSite {
  readonly origin?: string;
  readonly cloud?: string;
  readonly account?: string;
  readonly name?: string;
  readonly address?: string;
  readonly services?: { readonly [binding: string]: string };
  readonly ownTool?: boolean;
}

export async function readOwnSite(root: string): Promise<OwnSite> {
  const staged = process.env.PAKSHI_BUILD_PROJECT;
  if (staged && dirname(staged) === resolve(root))
    return JSON.parse(await readFile(join(staged, "pakshi.json"), "utf8"));
  const text = await readFile(join(root, "pakshi.json"), "utf8").catch(() => "{}");
  return JSON.parse(text);
}
