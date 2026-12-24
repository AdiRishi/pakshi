import type { Fields } from "./types.js";

const titleNames = ["title", "name", "heading", "label"];

/**
 * What staff call a record. The site does not say which field names it, so this prefers the
 * usual ones.
 */
export function titleField(fields: Fields) {
  const texts = Object.entries(fields).flatMap(([name, field]) =>
    field.type === "text" && !field.internal ? [{ name, multiline: field.multiline }] : [],
  );
  const best =
    texts.find(({ name }) => titleNames.includes(name)) ??
    texts.find(({ multiline }) => !multiline) ??
    texts[0];
  return best?.name;
}

/** Turns a name from code into words, such as "walkLeaders" into "Walk leaders". */
export function readableName(name: string) {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/g, " ")
    .toLowerCase()
    .replaceAll(/[-_]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
