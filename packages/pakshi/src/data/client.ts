import type { Change } from "@repo/data/contract";
import type { CollectionDefinition } from "@repo/definition";

import { refuseToRun } from "../advice.ts";
import { requireVisitor } from "../runtime/context.ts";
import { collectionOf, languageOf, type Scope } from "../scope.ts";
import type { DataInput } from "./calls.ts";
import { changesOf, type Condition } from "./changes.ts";
import { encodeFilter, encodeRecord } from "./encode.ts";
import { leaveOldAddress } from "./old-address.ts";
import type { Value, ValueObject } from "./value.ts";

export interface ReadOptions {
  readonly language?: string;
  readonly include?: { readonly [name: string]: true | undefined };
  readonly withPrivate?: boolean;
}
export interface ListOptions extends ReadOptions {
  readonly where?: ValueObject;
  readonly orderBy?: { readonly [field: string]: "asc" | "desc" | undefined };
  readonly limit?: number;
  readonly cursor?: string | null;
}
export interface Page {
  readonly items: readonly ValueObject[];
  readonly nextCursor: string | null;
}

export const pageSize = 25;
/** The most that one call brings. */
export const largestPage = 100;

/** `site.data.<name>`, with the methods that this kind of collection has. */
export function collectionClient(scope: Scope, name: string) {
  const { made, owned } = collectionOf(scope, name);
  if (made === "single") return singleClient(scope, name);
  const reads = readsOf(scope, name, false);
  if (made === "content") return { ...reads, left: leftOf(scope, name), ...contentWrites };
  return {
    ...reads,
    ...writesOf(scope, name, false),
    left: leftOf(scope, name),
    get mine() {
      if (!owned) return refuseToRun("notOwned");
      requireOwner(name);
      return { ...readsOf(scope, name, true), ...writesOf(scope, name, true) };
    },
  };
}

/** Stops `mine` in a handler, where nobody is visiting. */
export const requireOwner = (name: string) =>
  requireVisitor(
    `site.data.${name}.mine is for the visitor, and a handler has none. Use site.data.${name} with their accountId.`,
  );

const contentWrites = {
  create: () => refuseToRun("createContent"),
  update: () => refuseToRun("changeContent"),
  upsert: () => refuseToRun("changeContent"),
  delete: () => refuseToRun("deleteContent"),
};

const reading = (scope: Scope, name: string, mine: boolean, { language }: ReadOptions) => ({
  collection: collectionOf(scope, name).fullName,
  mine,
  language: languageOf(scope, language),
});
const shaping = ({ include = {}, withPrivate = false }: ReadOptions) => ({
  include: Object.keys(include).filter((reference) => include[reference]),
  withPrivate,
});

function readsOf(scope: Scope, name: string, mine: boolean) {
  const { fields } = collectionOf(scope, name);

  const list = async (options: ListOptions = {}) =>
    scope.ask<Page>("data.list", {
      ...reading(scope, name, mine, options),
      ...shaping(options),
      where: encodeFilter(name, options.where ?? {}),
      orderBy: Object.entries(options.orderBy ?? {}).flatMap(([field, order]) =>
        order ? [[field, order] as const] : [],
      ),
      limit: options.limit ?? pageSize,
      cursor: options.cursor ?? null,
    } satisfies DataInput<"data.list">);

  return {
    async get(idOrKey: string | ValueObject, options: ReadOptions = {}) {
      const isKey = idOrKey instanceof Object;
      const entry = await scope.ask<ValueObject | null>("data.get", {
        ...reading(scope, name, mine, options),
        ...shaping(options),
        by: isKey ? { key: encodeRecord(fields, idOrKey, { name, files: [] }) } : { id: idOrKey },
      } satisfies DataInput<"data.get">);
      if (isKey) leaveOldAddress(scope, name, idOrKey, entry, options);
      return entry;
    },
    list,
    async *all(options: Omit<ListOptions, "limit" | "cursor"> = {}) {
      let cursor: string | null = null;
      do {
        const page: Page = await list({ ...options, limit: largestPage, cursor });
        yield* page.items;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    count: async (options: ListOptions = {}) =>
      scope.ask<number>("data.count", {
        ...reading(scope, name, mine, options),
        where: encodeFilter(name, options.where ?? {}),
      } satisfies DataInput<"data.count">),
  };
}

function singleClient(scope: Scope, name: string) {
  const { fields, fullName } = collectionOf(scope, name);
  return {
    async get(options: ReadOptions = {}) {
      const entry = await scope.ask<ValueObject | null>("data.get", {
        ...reading(scope, name, false, options),
        ...shaping(options),
        by: { id: fullName },
      } satisfies DataInput<"data.get">);
      if (entry) return entry;
      const missing = Object.keys(fields).find((field) => !readsWithoutStaff(fields[field]));
      throw new Error(
        `Nobody has published ${name} yet${missing ? `, and ${missing} has no default` : ""}. Publish it in Studio.`,
      );
    },
  };
}

/** Whether a field has a value before anybody wrote one. */
const readsWithoutStaff = (field: CollectionDefinition["fields"][string] | undefined) =>
  !field ||
  field.kind === "boolean" ||
  ("optional" in field && field.optional === true) ||
  ("default" in field && field.default !== undefined);

function leftOf(scope: Scope, name: string) {
  const { capacity, fields, fullName } = collectionOf(scope, name);
  if (!capacity) return () => refuseToRun("noCapacity");
  const ask = async (which: ValueObject, rule?: string) =>
    scope.ask<number>("data.left", {
      collection: fullName,
      place: encodeRecord(fields, which, { name, files: [] }),
      ...(rule !== undefined && { rule }),
    } satisfies DataInput<"data.left">);
  const isMixed = new Set(capacity.flatMap(({ counts }) => counts ?? [])).size > 1;
  return (first: string | ValueObject = {}, which: ValueObject = {}) => {
    if (!(first instanceof Object)) return ask(which, first);
    return isMixed ? refuseToRun("mixedCounts") : ask(first);
  };
}

/** Saves changes together, and returns the records as they are now. */
const save = (scope: Scope, changes: readonly Change[], files: readonly File[]) =>
  scope.ask<readonly (ValueObject | null)[]>(
    "data.write",
    { changes } satisfies DataInput<"data.write">,
    files,
  );

function writesOf(scope: Scope, name: string, mine: boolean) {
  const changes = changesOf(scope, name, mine);
  async function saveOne(prepare: (files: File[]) => Change): Promise<Value> {
    const files: File[] = [];
    const [saved] = await save(scope, [prepare(files)], files);
    return saved;
  }
  return {
    create: (values: ValueObject) => saveOne((files) => changes.create(values, files)),
    update: (id: string, values: ValueObject, options?: Condition) =>
      saveOne((files) => changes.update(id, values, options, files)),
    upsert: (key: ValueObject, values: ValueObject) =>
      saveOne((files) => changes.upsert(key, values, files)),
    async delete(id: string, options?: Parameters<typeof changes.delete>[1]) {
      await saveOne(() => changes.delete(id, options));
    },
  };
}
