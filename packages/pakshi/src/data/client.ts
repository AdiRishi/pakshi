import type { Change } from "@repo/data/contract";
import type { CollectionDefinition } from "@repo/definition";
import { otherNames, refuseToRun, type Value, type ValueObject } from "@repo/module/site";

import { requireVisitor } from "../calling/context.ts";
import { collectionOf, languageOf, type Scope } from "../scope.ts";
import { changesOf, type Condition, type GivenId } from "./changes.ts";
import { encodeFilter, encodeRecord } from "./encode.ts";
import { leaveOldAddress } from "./old-address.ts";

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

/** What reading is called elsewhere. */
export const otherReads = {
  /** @deprecated */ find: "Use get({ slug }) for one, and list({ where }) for several.",
  /** @deprecated */ findMany: "Use list({ where }), or all({ where }) for every match.",
  /** @deprecated */ findOne: "Use get(id) or get({ slug }).",
  /** @deprecated */ findUnique: "Use get(id) or get({ slug }).",
  /** @deprecated */ findFirst: "Use list({ where, limit: 1 }), and take items[0].",
  /** @deprecated */ query: "Use list({ where }).",
  /** @deprecated */ collect: "Use all({ where }), in a for await loop.",
  /** @deprecated */ paginate:
    "Use list({ limit, cursor }), with the nextCursor of the page before.",
} as const;
/** What writing is called elsewhere. */
export const otherWrites = {
  /** @deprecated */ insert: "Use create({ ... }).",
  /** @deprecated */ add: "Use create({ ... }).",
  /** @deprecated */ save: "Use create({ ... }) for a new one, and update(id, { ... }) for a change.",
  /** @deprecated */ patch: "Use update(id, { ... }).",
  /** @deprecated */ set: "Use update(id, { ... }).",
  /** @deprecated */ remove: "Use delete(id).",
} as const;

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

  const list = async (options: ListOptions = {}): Promise<Page> =>
    scope.ask("data.list", {
      ...reading(scope, name, mine, options),
      ...shaping(options),
      where: encodeFilter(name, options.where ?? {}),
      orderBy: Object.entries(options.orderBy ?? {}).flatMap(([field, order]) =>
        order ? [[field, order] as const] : [],
      ),
      limit: options.limit ?? pageSize,
      cursor: options.cursor ?? null,
    });

  return {
    async get(idOrKey: string | ValueObject, options: ReadOptions = {}) {
      const isKey = idOrKey instanceof Object;
      const entry = await scope.ask("data.get", {
        ...reading(scope, name, mine, options),
        ...shaping(options),
        by: isKey ? { key: encodeRecord(fields, idOrKey, { name, files: [] }) } : { id: idOrKey },
      });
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
    count: async (options: ListOptions = {}): Promise<number> =>
      scope.ask("data.count", {
        ...reading(scope, name, mine, options),
        where: encodeFilter(name, options.where ?? {}),
      }),
    ...otherNames(otherReads),
  };
}

function singleClient(scope: Scope, name: string) {
  const { fields, fullName } = collectionOf(scope, name);
  return {
    async get(options: ReadOptions = {}) {
      const entry = await scope.ask("data.get", {
        ...reading(scope, name, false, options),
        ...shaping(options),
        by: { id: fullName },
      });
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
  const ask = async (which: ValueObject, rule?: string): Promise<number> =>
    scope.ask("data.left", {
      collection: fullName,
      place: encodeRecord(fields, which, { name, files: [] }),
      ...(rule !== undefined && { rule }),
    });
  const isMixed = new Set(capacity.flatMap(({ counts }) => counts ?? [])).size > 1;
  return (first: string | ValueObject = {}, which: ValueObject = {}) => {
    if (!(first instanceof Object)) return ask(which, first);
    return isMixed ? refuseToRun("mixedCounts") : ask(first);
  };
}

/** Saves changes together, and returns the records as they are now. */
const save = (scope: Scope, changes: readonly Change[], files: readonly File[]) =>
  scope.ask("data.write", { changes }, files);

function writesOf(scope: Scope, name: string, mine: boolean) {
  const changes = changesOf(scope, name, mine);
  async function saveOne(prepare: (files: File[]) => Change): Promise<Value> {
    const files: File[] = [];
    const [saved] = await save(scope, [prepare(files)], files);
    return saved;
  }
  return {
    create: (values: ValueObject, options?: GivenId) =>
      saveOne((files) => changes.create(values, options, files)),
    update: (id: string, values: ValueObject, options?: Condition) =>
      saveOne((files) => changes.update(id, values, options, files)),
    upsert: (key: ValueObject, values: ValueObject) =>
      saveOne((files) => changes.upsert(key, values, files)),
    async delete(id: string, options?: Parameters<typeof changes.delete>[1]) {
      await saveOne(() => changes.delete(id, options));
    },
    ...otherNames(otherWrites),
  };
}
