import { readFileSync } from "node:fs";
import { join } from "node:path";

import { marked } from "marked";

const root = join(import.meta.dirname, "../../..");
const packages = ["packages/pakshi", "apps/cli", "packages/pakshi-module", "apps/create-pakshi"];
const repository = "https://github.com/AdiRishi/pakshi";

const { version }: { version: string } = JSON.parse(
  readFileSync(join(root, "packages/pakshi/package.json"), "utf8"),
);

const sections = new Map([
  ["Major Changes", new Set<string>()],
  ["Minor Changes", new Set<string>()],
  ["Patch Changes", new Set<string>()],
]);
let previous: string | undefined;

for (const directory of packages) {
  const tokens = marked.lexer(readFileSync(join(root, directory, "CHANGELOG.md"), "utf8"));
  const start = tokens.findIndex(
    (token) => token.type === "heading" && token.depth === 2 && token.text === version,
  );
  if (start === -1) throw new Error(`${directory}/CHANGELOG.md has no entry for ${version}`);

  let entries: Set<string> | undefined;
  for (const token of tokens.slice(start + 1)) {
    if (token.type === "heading" && token.depth === 2) {
      previous = token.text;
      break;
    }
    if (token.type === "heading") entries = sections.get(token.text);
    if (token.type === "list") for (const item of token.items) entries?.add(item.raw.trim());
  }
}

// A changeset can be minor for one package and patch for another. List it once, under the larger.
const listed = new Set<string>();
for (const [heading, entries] of sections) {
  const added = entries.difference(listed);
  if (added.size === 0) continue;
  console.log(`### ${heading}\n\n${[...added].join("\n\n")}\n`);
  for (const entry of added) listed.add(entry);
}

console.log(`**Full changelog**: ${repository}/compare/pakshi@${previous}...pakshi@${version}`);
