import { type FieldDefinition, type Fields, inputsOf, isLeftEmpty } from "@repo/definition";
import type { Value, ValueObject } from "@repo/module/site";

import { countryCode } from "./country.ts";
import { parts, unpack } from "./pack.ts";

const partsOfAddress = ["name", "line1", "line2", "city", "region", "postcode", "country", "phone"];

/**
 * Reads the inputs of `<ActionForm>`. What is inside a group or an address has a dot in its name. An
 * input that nobody used is left out, but for a box: a browser sends nothing for one that isn't ticked.
 */
function readForm(form: FormData, fields: Fields, reads: string): ValueObject {
  const readOne = (name: string, field: FieldDefinition): Value => {
    if (field.kind === "boolean") return form.has(name) && form.get(name) !== "false";
    if (field.kind === "group") {
      const group = readAll(field.fields, `${name}.`);
      return Object.values(group).every((value) => !value) ? undefined : group;
    }
    if (field.kind === "address") {
      const written = partsOfAddress.map((part) => [part, form.get(`${name}.${part}`) ?? ""]);
      const address: { [part: string]: string } = Object.fromEntries(written);
      if (isLeftEmpty(field, address)) return undefined;
      return { ...address, country: countryCode(address["country"] ?? "", reads) };
    }
    if ("many" in field && field.many) return form.getAll(name).filter(Boolean);
    const value = form.get(name);
    // A browser counts a line break once for `maxLength`, and sends two characters.
    if (typeof value === "string") return value.replaceAll("\r\n", "\n");
    return value?.size ? value : undefined;
  };
  const readAll = (all: Fields, prefix = "") =>
    Object.fromEntries(
      Object.entries(all).map(([name, field]) => [name, readOne(prefix + name, field)]),
    );

  const added = form.get(parts.values);
  const typed = Object.entries(readAll(fields)).filter(([, value]) => value !== undefined);
  const inputs = [...form.keys()];
  const fixed = Object.entries(typeof added === "string" ? unpack(added, form) : {}).filter(
    // What somebody typed counts.
    ([name]) => !inputs.some((input) => input === name || input.startsWith(`${name}.`)),
  );
  return Object.fromEntries([...typed, ...fixed]);
}

/** The input that a page sent as a form: from `<ActionForm>`, or packed because a file is in it. */
export function inputIn(form: FormData, fields: Fields, reads: string) {
  const packed = form.get(parts.input);
  return typeof packed === "string" ? unpack(packed, form) : readForm(form, fields, reads);
}

/** The inputs of a form that no field stands behind. */
export function unreadIn(form: FormData, fields: Fields) {
  if (form.has(parts.input)) return [];
  const known = inputsOf(fields);
  return [...new Set(form.keys())].filter(
    (name) => !name.startsWith("pakshi.") && !Object.hasOwn(known, name),
  );
}
