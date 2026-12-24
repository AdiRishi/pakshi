import type { Fields } from "./types.js";

const titleNames = ["title", "name", "heading", "label"];

/** The site does not say which field names a record, so this prefers the usual ones. */
export function titleField(fields: Fields) {
  const texts = Object.entries(fields).flatMap(([name, field]) =>
    field.type === "text" ? [{ name, multiline: field.multiline }] : [],
  );
  const best =
    texts.find(({ name }) => titleNames.includes(name)) ??
    texts.find(({ multiline }) => !multiline) ??
    texts[0];
  return best?.name;
}
