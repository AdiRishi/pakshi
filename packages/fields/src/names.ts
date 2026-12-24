import type { Field, Fields } from "./types.ts";
import { defaultOf, validateValues } from "./values.ts";

export function storageKey(name: string, field: Field) {
  return field.key ?? name;
}

const reserved = new Set(["constructor", "prototype", "__proto__"]);

/** SQLite and Studio both treat names that differ only in case as the same. */
export function checkNames(names: readonly string[], path: string) {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/u.test(name) || reserved.has(key))
      throw new Error(`Use letters, digits and underscores for the name ${path}.${name}.`);
    if (seen.has(key)) throw new Error(`Two names at ${path} read as "${key}".`);
    seen.add(key);
  }
}

/** A field with one plain value, which can be sorted, indexed and unique. */
export function isScalar(field: Field) {
  switch (field.type) {
    case "blocks":
    case "group":
    case "list":
    case "richText":
      return false;
    case "reference":
      return !field.many;
    default:
      return true;
  }
}

export function hasMediaFields(fields: Fields): boolean {
  return Object.values(fields).some((field) => {
    switch (field.type) {
      case "media":
        return true;
      case "group":
        return hasMediaFields(field.fields);
      case "blocks":
        return Object.values(field.blocks).some(hasMediaFields);
      default:
        return false;
    }
  });
}

interface Checks {
  readonly collections: readonly string[];
  /** Whether a field inside a group or a block can have a storage key. */
  readonly nestedKeys?: boolean;
}

export function checkFields(fields: Fields, path: string, checks: Checks, nested = false) {
  const { collections, nestedKeys = false } = checks;
  const names = Object.keys(fields);
  checkNames(names, path);
  const entries = Object.entries(fields);
  if (!nested || nestedKeys)
    checkNames(
      entries.map(([name, field]) => storageKey(name, field)),
      path,
    );
  const declared = new Set(names.map((name) => name.toLowerCase()));
  for (const [name, field] of entries) {
    const key = path + "." + name;
    if (nested && !nestedKeys && field.key !== undefined)
      throw new Error(`Only top-level fields can have storage keys. Check ${key}.`);
    if (nested && field.localized) throw new Error(`Localize the parent of ${key} instead.`);
    if (nested && field.readOnly) throw new Error(`Make the parent of ${key} read-only instead.`);
    if (field.unique && (nested || !isScalar(field)))
      throw new Error(`Only top-level scalar fields can be unique. Check ${key}.`);
    const preset = defaultOf(field);
    if (preset !== undefined) {
      if (nested) throw new Error(`Only top-level fields can have a default. Check ${key}.`);
      if (field.unique) throw new Error(`Only one record could use the default of unique ${key}.`);
      if (Object.keys(validateValues({ [name]: field }, { [name]: preset }, true)).length)
        throw new Error(`${key} cannot use its default, because it does not accept that value.`);
    }
    switch (field.type) {
      case "reference": {
        if (nested) throw new Error(`Move the reference at ${key} to a top-level field.`);
        if (!collections.includes(field.collection))
          throw new Error(`Unknown collection ${field.collection} at ${key}.`);
        const generated = name + (field.many ? "Ids" : "Id");
        if (declared.has(generated.toLowerCase()))
          throw new Error(`Reference ${key} already exposes ${generated}.`);
        break;
      }
      case "group":
        checkFields(field.fields, key, checks, true);
        break;
      case "blocks":
        checkNames(Object.keys(field.blocks), key);
        for (const [type, block] of Object.entries(field.blocks))
          checkFields(block, key + "." + type, checks, true);
        break;
    }
  }
}

export function checkGroups(
  fields: Fields,
  path: string,
  groups: readonly (readonly string[])[] = [],
) {
  for (const name of groups.flat()) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!field || !isScalar(field))
      throw new Error(
        `Indexes and unique rules need top-level scalar fields. Check ${path}.${name}.`,
      );
  }
}
