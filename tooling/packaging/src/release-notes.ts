import { readFileSync } from "node:fs";
import { join } from "node:path";

import { marked } from "marked";

const root = join(import.meta.dirname, "../../..");
const directories = ["packages/pakshi", "apps/cli", "packages/pakshi-module", "apps/create-pakshi"];
const repository = "https://github.com/AdiRishi/pakshi";

const { version }: { version: string } = JSON.parse(
  readFileSync(join(root, "packages/pakshi/package.json"), "utf8"),
);

const packagesByChange = new Map<string, string[]>();
let previous: string | undefined;

for (const directory of directories) {
  const { name }: { name: string } = JSON.parse(
    readFileSync(join(root, directory, "package.json"), "utf8"),
  );
  const tokens = marked.lexer(readFileSync(join(root, directory, "CHANGELOG.md"), "utf8"));
  const start = tokens.findIndex(
    (token) => token.type === "heading" && token.depth === 2 && token.text === version,
  );
  if (start === -1) throw new Error(`${directory}/CHANGELOG.md has no entry for ${version}`);

  for (const token of tokens.slice(start + 1)) {
    if (token.type === "heading" && token.depth === 2) {
      previous = token.text;
      break;
    }
    if (token.type !== "list") continue;
    for (const item of token.items) {
      const change = item.raw.trim();
      packagesByChange.set(change, [...(packagesByChange.get(change) ?? []), name]);
    }
  }
}

// GitHub reads a bare @pakshi as a mention of that account, so the names are code.
const list = new Intl.ListFormat("en-GB");
const sections = Map.groupBy(
  [...packagesByChange].toSorted(([, a], [, b]) => b.length - a.length),
  ([, names]) =>
    names.length === directories.length
      ? "All packages"
      : list.format(names.map((name) => `\`${name}\``)),
);

for (const [heading, changes] of sections) {
  console.log(`### ${heading}\n\n${changes.map(([change]) => change).join("\n\n")}\n`);
}

console.log(`**Full changelog**: ${repository}/compare/pakshi@${previous}...pakshi@${version}`);
