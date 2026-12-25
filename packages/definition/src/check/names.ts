import { storedName } from "../fields/fields.ts";
import { ownNamesOf } from "../site/own-names.ts";
import { partNames } from "../site/permissions.ts";
import type { CollectionDefinition } from "../site/site.ts";
import { ownerOf } from "../wire/wire.ts";
import { includedName } from "./included-name.ts";

export const isName = (name: string) => /^[a-z][a-z0-9_]*$/iu.test(name);

export function checkNames(collection: string, definition: CollectionDefinition) {
  const { fields, made, staffQuestions } = definition;
  const ownNames = ownNamesOf(definition);
  const problems = [];
  const { extension, name: ownName } = ownerOf(collection);
  if (!isName(ownName) || (extension !== null && !/^[\w.-]+$/u.test(extension)))
    problems.push(`"${collection}" can't be the name of a collection. Use letters and numbers.`);
  if (extension === null && partNames.has(ownName))
    problems.push(
      `"${collection}" is the name of a part of Pakshi, and its permissions would be taken for that part's. Choose another name for this collection.`,
    );
  const stored = Object.entries(fields).map(([name, field]) => storedName(name, field));
  if (made === "form" && staffQuestions && ("answers" in fields || stored.includes("answers")))
    problems.push(
      `${collection}.answers has the name under which Pakshi keeps the answers to staff's questions. Choose another name.`,
    );
  for (const [name, field] of Object.entries(fields)) {
    if (!isName(name))
      problems.push(`"${name}" can't be a field of ${collection}. Use letters and numbers.`);
    if (ownNames.includes(name))
      problems.push(
        `${collection}.${name} has a name that Pakshi uses itself. Choose another name.`,
      );
    const included = includedName(name, field);
    if (included !== undefined && included in fields)
      problems.push(
        `${collection}.${included} has the name under which include adds what ${name} points at. Choose another name.`,
      );
  }
  return problems;
}
