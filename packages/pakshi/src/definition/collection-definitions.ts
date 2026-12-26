import {
  type CollectionDefinition,
  type FieldDefinition,
  type Fields as FieldDefinitions,
  productsCollection,
} from "@repo/definition";
import { nameWithOwner } from "@repo/definition/wire";
import type { CollectionOptions, Collections, Fields } from "@repo/module/site";

import { encodeFilter } from "../data/encode.ts";

/** Brings the collections of the site, or of one extension, into the form that the Runtime reads. */
export const collectionDefinitions = (data: Collections, extension: string | null) =>
  Object.fromEntries(
    Object.entries(data).map(([name, collection]) => [
      nameWithOwner(name, extension),
      // SAFETY: Only content(), single(), records() and form() make one, and they keep every option.
      collectionDefinition(name, collection as CollectionOptions, extension),
    ]),
  );

function collectionDefinition(
  name: string,
  { fields, showIf, capacity, unique, indexes, todo, ...options }: CollectionOptions,
  extension: string | null,
): CollectionDefinition {
  return {
    ...options,
    fields: pointAtOwn(fields, extension),
    ...(showIf && { showIf: mapValues(showIf, (when) => encodeFilter(name, when)) }),
    ...(capacity && {
      capacity: [capacity].flat().map(({ where, ...rule }) => ({
        ...rule,
        // "all" is what a rule without a filter means.
        ...(where && where !== "all" && { where: encodeFilter(name, where) }),
      })),
    }),
    ...(todo && { todo: encodeFilter(name, todo) }),
    ...(unique && { unique: unique.map((rule) => [rule].flat()) }),
    ...(indexes && { indexes: indexes.map((index) => [index].flat()) }),
  };
}

/** The fields of an account, a product, a button or anything else that isn't a collection. */
export const fieldDefinitions = (fields: Fields = {}, extension: string | null = null) =>
  // SAFETY: Only `field` makes one, and it is its definition.
  pointAtOwn(fields as FieldDefinitions, extension);

/** The references of an extension point at its own collections, which have longer names here. */
function pointAtOwn(fields: FieldDefinitions, extension: string | null): FieldDefinitions {
  if (extension === null) return fields;
  return mapValues(fields, (field): FieldDefinition => {
    // The shop is the one of the site.
    if (field.kind === "reference" && field.to !== productsCollection)
      return { ...field, to: nameWithOwner(field.to, extension) };
    if (field.kind === "list" || field.kind === "group")
      return { ...field, fields: pointAtOwn(field.fields, extension) };
    if (field.kind === "blocks")
      return { ...field, types: mapValues(field.types, (type) => pointAtOwn(type, extension)) };
    return field;
  });
}

const mapValues = <From, To>(
  values: { readonly [name: string]: From },
  change: (value: From) => To,
) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, change(value)]));
