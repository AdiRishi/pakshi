import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** What `pakshi.json` says of a site in its owner's account. The command checks it. */
interface OwnSite {
  readonly account?: string;
  readonly name?: string;
  readonly address?: string;
  readonly services?: { readonly [binding: string]: string };
  readonly ownTool?: boolean;
}

export async function readOwnSite(root: string): Promise<OwnSite> {
  const text = await readFile(join(root, "pakshi.json"), "utf8").catch(() => "{}");
  return JSON.parse(text);
}
