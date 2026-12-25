import { type SiteDefinition } from "@repo/definition";
import { collectionName } from "@repo/definition/wire";
import type { ValueObject } from "@repo/module/site";

import type { Ask } from "./calling/calls.ts";

/** Whose client it is, the site's own or an extension's, and what that client needs to know. */
export interface Scope {
  readonly ask: Ask;
  /** The extension's ID, or `null` for the site itself. */
  readonly extension: string | null;
  readonly definition: Omit<SiteDefinition, "handlers">;
}

/** Finds a collection by the name that the caller knows it by. */
export function collectionOf({ definition, extension }: Scope, name: string) {
  const fullName = collectionName(name, extension);
  const collection = definition.collections[fullName];
  if (!collection) throw new Error(`There is no collection "${name}" in data.`);
  return { ...collection, fullName };
}

/** Writes `{ bookings: ... }` with the names in the definition, which are longer in an extension. */
export const withFullNames = <Value>(
  { extension }: Scope,
  byCollection: { readonly [name: string]: Value | undefined },
) =>
  Object.fromEntries(
    Object.entries(byCollection).flatMap(([name, value]) =>
      value === undefined ? [] : [[collectionName(name, extension), value]],
    ),
  );

/** The other way round, for what the Runtime answers. */
export const withOwnNames = <Values extends ValueObject | null>(
  scope: Scope,
  byCollection: Values,
) =>
  byCollection &&
  Object.fromEntries(
    Object.entries(byCollection).map(([name, value]) => [ownName(scope, name), value]),
  );

export const ownName = ({ extension }: Scope, fullName: string) =>
  extension === null ? fullName : fullName.slice(collectionName("", extension).length);

/** The collections of this owner that hold records, by both of their names. */
export const recordCollections = (scope: Scope) =>
  Object.entries(scope.definition.collections).flatMap(([fullName, { made }]) => {
    const owned =
      scope.extension === null
        ? !fullName.includes("/")
        : fullName.startsWith(collectionName("", scope.extension));
    return made === "records" && owned ? [{ name: ownName(scope, fullName), fullName }] : [];
  });

/** The language to ask for, or `null` on a site that has only one. */
export const languageOf = ({ definition: { languages } }: Scope, language: string = languages[0]) =>
  languages.length > 1 ? language : null;
