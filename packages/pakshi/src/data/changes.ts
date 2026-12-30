import type { Change } from "@repo/data/contract";
import { authorError, type Revision, type ValueObject } from "@repo/module/site";

import { collectionOf, type Scope } from "../scope.ts";
import { encodeFilter, encodeRecord } from "./encode.ts";

export type UpdateTarget = string | Revision;

export interface Condition {
  readonly if?: ValueObject;
}

/** For `create`. Without an ID, the record gets a new one. */
export interface GivenId {
  readonly id?: string;
}

/** The writes of one collection as messages, for a call of their own or for a batch. */
export function changesOf(scope: Scope, name: string) {
  const { fields, fullName } = collectionOf(scope, name);
  const encode = (values: ValueObject, files: File[]) =>
    encodeRecord(fields, values, { name, files });
  const condition = (options: Condition = {}) => ({
    if: options.if ? encodeFilter(name, options.if) : null,
  });
  function updating(target: UpdateTarget, options?: Condition) {
    if (typeof target === "string") return { id: target, ...condition(options) };
    if (options?.if !== undefined)
      throw authorError(
        "update(record, changes) checks the record's version. To use if, pass the ID instead.",
      );
    return { id: target.id, ...condition({ if: { version: target.version } }) };
  }
  const newId = () => crypto.randomUUID();

  return {
    create: (values: ValueObject, { id = newId() }: GivenId = {}, files: File[]) =>
      ({
        change: "create",
        collection: fullName,
        id,
        values: encode(values, files),
      }) satisfies Change,
    update: (
      target: UpdateTarget,
      values: ValueObject,
      options: Condition | undefined,
      files: File[],
    ) =>
      ({
        change: "update",
        collection: fullName,
        ...updating(target, options),
        values: encode(values, files),
      }) satisfies Change,
    upsert: (key: ValueObject, values: ValueObject, files: File[]) =>
      ({
        change: "upsert",
        collection: fullName,
        id: newId(),
        key: encode(key, files),
        values: encode(values, files),
      }) satisfies Change,
    delete: (id: string, options: Condition & { readonly forever?: boolean } = {}) =>
      ({
        change: "delete",
        collection: fullName,
        id,
        ...condition(options),
        forever: options.forever ?? false,
      }) satisfies Change,
  };
}
