import { checkFields, checkGroups, checkNames, defaultOf } from "@repo/fields";

import type { ContentConfig } from "./types.ts";

export function validateConfig(config: ContentConfig) {
  const locales = Intl.getCanonicalLocales([...config.locales]);
  if (locales.length !== config.locales.length)
    throw new Error("Provide distinct content locales.");
  if (!config.locales.includes(config.defaultLocale)) {
    throw new Error("The default content locale must be enabled.");
  }
  const collections = Object.keys(config.collections);
  checkNames(collections, "collections");
  for (const [name, { fields, indexes }] of Object.entries(config.collections)) {
    if (name === "preview") throw new Error("The collection name preview is reserved.");
    checkFields(fields, name, { collections });
    checkGroups(fields, name, indexes);
    for (const [field, definition] of Object.entries(fields)) {
      if (defaultOf(definition) !== undefined)
        throw new Error(`${name}.${field} cannot have a default, because Content does not use it.`);
      if (definition.readOnly)
        throw new Error(
          `${name}.${field} cannot be readOnly, because only staff write published entries. Remove readOnly, or remove publishing: true from ${name}.`,
        );
    }
  }
}
