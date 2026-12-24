import { checkFields, checkGroups, checkNames, hasMediaFields } from "@repo/fields";

import type { ContentOptions } from "./types.ts";

/** Names that `site.content` uses for something else. */
const reserved = ["preview"];

export function checkContent(
  { locales, defaultLocale, collections }: ContentOptions,
  hasMedia: boolean,
) {
  if (Intl.getCanonicalLocales([...locales]).length !== locales.length)
    throw new Error("Two of the languages in content() are the same.");
  if (!locales.includes(defaultLocale))
    throw new Error(`Add the default language "${defaultLocale}" to locales in content().`);
  const names = Object.keys(collections);
  checkNames(names, "collections");
  for (const [name, { fields, indexes }] of Object.entries(collections)) {
    if (reserved.includes(name))
      throw new Error(`Rename the collection "${name}". The SDK uses that name.`);
    checkFields(fields, name, { collections: names, nestedKeys: true });
    checkGroups(fields, name, indexes);
    if (Object.hasOwn(fields, "id")) throw new Error(`Rename ${name}.id. Every entry has its own.`);
    for (const [field, { internal }] of Object.entries(fields))
      if (internal)
        throw new Error(
          `${name}.${field} cannot be internal, because staff publish it with the entry. Use readOnly: true.`,
        );
    if (!hasMedia && hasMediaFields(fields))
      throw new Error(
        `${name} has an image field, which needs Media. Add media() from @pakshi/media to modules in pakshi.config.ts.`,
      );
  }
}
