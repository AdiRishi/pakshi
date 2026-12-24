import { Buffer } from "node:buffer";
import { extname } from "node:path";

import mime from "mime";

import type { BuildFile } from "./build.ts";

/** Holds Cloudflare's rules for the headers of public files. */
const rulesFile = "_headers";

function headerRules(assets: readonly BuildFile[]) {
  const own = assets.find(({ path }) => path === rulesFile);
  const text = Buffer.from(own?.bytes ?? []).toString("utf8");
  const paths: string[] = [];
  /** The paths whose rule sets or drops the content type. */
  const typed = new Set<string>();
  for (const line of text.split("\n").map((entry) => entry.trim())) {
    if (/^(?:\/|\S+:\/\/)/u.test(line)) paths.push(line);
    const path = paths.at(-1);
    if (path && /^(?:!\s*)?content-type\s*(?::|$)/iu.test(line)) typed.add(path);
  }
  const added = [...new Set(assets.map((file) => extname(file.path)))].flatMap((extension) => {
    const path = "/*" + extension;
    const type = mime.getType(extension);
    // Cloudflare applies the rules in alphabetical order of their paths and merges those with the
    // same one. The site's own rule can only replace this one if it comes later.
    const earlier = [...typed].some((other) => other.endsWith(extension) && other <= path);
    if (!type || earlier) return [];
    const charset = type.startsWith("text/") ? "; charset=utf-8" : "";
    return [`${path}\n  Content-Type: ${type}${charset}`];
  });
  return { own, text, added, count: paths.length + added.length };
}

/** Cloudflare reads only the first 100. */
export const countHeaderRules = (assets: readonly BuildFile[]) => headerRules(assets).count;

/**
 * Alchemy knows the content type of a few kinds of file, and uploads the others as plain bytes.
 * This adds a rule for each kind to the site's own `_headers`, so that a file has the same type
 * online as in a local preview.
 */
export function withContentTypes(assets: readonly BuildFile[]): BuildFile[] {
  const { own, text, added } = headerRules(assets);
  // Cloudflare joins the values of two rules, unless the later one drops the first.
  const replacing = text.replaceAll(/^([ \t]*)(?=content-type[ \t]*:)/gimu, "$1! Content-Type\n$1");
  return [
    ...assets.filter((file) => file !== own),
    { path: rulesFile, bytes: Buffer.from([replacing.trimEnd(), ...added].join("\n") + "\n") },
  ];
}
