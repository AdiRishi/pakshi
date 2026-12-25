import type { CollectionDefinition, Fields, SiteDefinition } from "@repo/definition";

type Definition = Omit<SiteDefinition, "handlers">;

/** Finds the mistakes in a definition that its types can't show, before the site starts. */
export function checkDefinition({ timeZone, languages, collections, shop }: Definition) {
  checkTimeZone(timeZone);
  for (const language of languages) checkLanguage(language);
  for (const [name, collection] of Object.entries(collections)) {
    checkPath(name, collection);
    checkFields(name, collection.fields, collections);
  }
  if (shop?.path !== undefined && !namesIn(shop.path).includes("slug"))
    throw new Error('The path of shop needs $slug, as in "/products/$slug".');
}

function checkTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    throw new Error(`"${timeZone}" isn't a time zone. Use a name such as "Asia/Kolkata".`);
  }
}

function checkLanguage(language: string) {
  try {
    Intl.getCanonicalLocales(language);
  } catch {
    throw new Error(`"${language}" isn't a language. Use a code such as "en-GB" or "fr".`);
  }
}

/** The names in a path, such as "language" and "slug" in `/$language/news/$slug`. */
const namesIn = (path: string) => Array.from(path.matchAll(/\$(\w+)/gu), ([, name = ""]) => name);

function checkPath(collection: string, { made, path = "", fields }: CollectionDefinition) {
  for (const name of namesIn(path)) {
    if (name === "language" || (made === "content" && name === "id")) continue;
    if (made === "single")
      throw new Error(
        `The path of ${collection} has $${name}, but there is only one ${collection}. Only $language can be in it.`,
      );
    if (fields[name]?.kind !== "slug")
      throw new Error(
        `The path of ${collection} has $${name}, but ${collection} has no slug with that name. Add ${name}: field.slug({ from: "title" }) to its fields, or change the path.`,
      );
  }
}

function checkFields(place: string, fields: Fields, collections: Definition["collections"]) {
  for (const [name, field] of Object.entries(fields)) {
    const here = `${place}.${name}`;
    if (field.kind === "reference" && !collections[field.to])
      throw new Error(`${here} points at "${field.to}", but there is no collection "${field.to}".`);
    if (field.kind === "slug" && !fields[field.from])
      throw new Error(
        `${here} is made from "${field.from}", but there is no field "${field.from}" beside it.`,
      );
    if (field.kind === "privateLink" && !namesIn(field.path).includes("token"))
      throw new Error(`The path of ${here} needs $token, as in "/visit/$token".`);
    if (field.kind === "list") checkFields(here, field.fields, collections);
    if (field.kind === "blocks")
      for (const [type, inner] of Object.entries(field.types))
        checkFields(`${here}.${type}`, inner, collections);
  }
}
