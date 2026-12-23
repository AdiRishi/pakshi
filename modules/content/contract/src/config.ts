import { storageKey } from "@repo/fields";

import type { ContentConfig, Field, Fields } from "./types.ts";

const reserved = new Set(["constructor", "prototype", "__proto__"]);

function checkNames(names: readonly string[], path: string) {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/u.test(name) || reserved.has(key)) {
      throw new Error(`Invalid content key at ${path}.${name}.`);
    }
    if (seen.has(key)) throw new Error(`Ambiguous content key at ${path}.${name}.`);
    seen.add(key);
  }
}

export function isScalar(field: Field) {
  switch (field.type) {
    case "blocks":
    case "group":
    case "richText":
      return false;
    case "reference":
      return !field.many;
    default:
      return true;
  }
}

function checkFields(config: ContentConfig, fields: Fields, path: string, nested: boolean) {
  const names = Object.keys(fields);
  checkNames(names, path);
  const entries = Object.entries(fields);
  if (!nested)
    checkNames(
      entries.map(([name, field]) => storageKey(name, field)),
      path,
    );
  const declared = new Set(names.map((name) => name.toLowerCase()));
  for (const [name, field] of entries) {
    const key = path + "." + name;
    if (nested && field.key !== undefined)
      throw new Error(`Only top-level fields can have storage keys. Check ${key}.`);
    if (nested && field.localized) throw new Error(`Localize the parent of ${key} instead.`);
    if (field.unique && (nested || !isScalar(field))) {
      throw new Error(`Only top-level scalar fields can be unique. Check ${key}.`);
    }
    switch (field.type) {
      case "reference": {
        if (nested) throw new Error(`Move the reference at ${key} to a top-level field.`);
        if (!Object.hasOwn(config.collections, field.collection)) {
          throw new Error(`Unknown collection ${field.collection} at ${key}.`);
        }
        const generated = name + (field.many ? "Ids" : "Id");
        if (declared.has(generated.toLowerCase())) {
          throw new Error(`Reference ${key} already exposes ${generated}.`);
        }
        break;
      }
      case "group":
        checkFields(config, field.fields, key, true);
        break;
      case "blocks":
        checkNames(Object.keys(field.blocks), key);
        for (const [type, block] of Object.entries(field.blocks)) {
          checkFields(config, block, key + "." + type, true);
        }
        break;
    }
  }
}

export function validateConfig(config: ContentConfig) {
  const locales = Intl.getCanonicalLocales([...config.locales]);
  if (locales.length !== config.locales.length)
    throw new Error("Provide distinct content locales.");
  if (!config.locales.includes(config.defaultLocale)) {
    throw new Error("The default content locale must be enabled.");
  }
  checkNames(Object.keys(config.collections), "collections");
  for (const [name, collection] of Object.entries(config.collections)) {
    if (name === "preview") throw new Error("The collection name preview is reserved.");
    checkFields(config, collection.fields, name, false);
    for (const index of collection.indexes ?? []) {
      for (const key of index) {
        const field = collection.fields[key];
        if (!Object.hasOwn(collection.fields, key) || !field || !isScalar(field)) {
          throw new Error(`Indexes need top-level scalar fields. Check ${name}.${key}.`);
        }
      }
    }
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
