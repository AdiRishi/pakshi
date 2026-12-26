import type { FieldDefinition, Fields } from "@repo/definition";
import { isLeftEmpty } from "@repo/definition";
import type { Value, ValueObject } from "@repo/module/site";

import { parts, unpack } from "./pack.ts";

const partsOfAddress = ["name", "line1", "line2", "city", "region", "postcode", "country", "phone"];

/**
 * Reads the inputs of `<ActionForm>`. What is inside a group or an address has a dot in its name. An
 * input that nobody used is left out, but for a box: a browser sends nothing for one that isn't ticked.
 */
export function readForm(form: FormData, fields: Fields): ValueObject {
  const readOne = (name: string, field: FieldDefinition): Value => {
    if (field.kind === "boolean") return form.has(name) && form.get(name) !== "false";
    if (field.kind === "group") {
      const group = readAll(field.fields, `${name}.`);
      return Object.values(group).every((value) => !value) ? undefined : group;
    }
    if (field.kind === "address") {
      const written = partsOfAddress.map((part) => [part, form.get(`${name}.${part}`) ?? ""]);
      const address: { [part: string]: string } = Object.fromEntries(written);
      return isLeftEmpty(field, address) ? undefined : address;
    }
    if ("many" in field && field.many) return form.getAll(name).filter(Boolean);
    const value = form.get(name);
    return value === null || (value instanceof File && !value.size) ? undefined : value;
  };
  const readAll = (all: Fields, prefix = "") =>
    Object.fromEntries(
      Object.entries(all).map(([name, field]) => [name, readOne(prefix + name, field)]),
    );

  const added = form.get(parts.values);
  const typed = Object.entries(readAll(fields)).filter(([, value]) => value !== undefined);
  return { ...Object.fromEntries(typed), ...(typeof added === "string" && unpack(added, form)) };
}
