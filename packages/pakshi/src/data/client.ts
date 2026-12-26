import type { Change } from "@repo/data/contract";
import { otherNames, refuseToRun, type Value, type ValueObject } from "@repo/module/site";

import { isInQuery, noteHeadOf } from "../calling/context.ts";
import { collectionOf, languageOf, type Scope } from "../scope.ts";
import { changesOf, type Condition, type GivenId } from "./changes.ts";
import { draftOf, draftsOf } from "./drafts.ts";
import { encodeFilter, encodeRecord } from "./encode.ts";
import { addressAsked, leaveOldAddress, onlyChosen, withPage } from "./old-address.ts";
import { everything, listingOf, type PageOptions, showPage } from "./pages.ts";

export interface ReadOptions {
  readonly language?: string;
  readonly fallback?: boolean;
  readonly include?: { readonly [name: string]: true | undefined };
  readonly withPrivate?: boolean;
  readonly select?: { readonly [name: string]: true | undefined };
  readonly currency?: string;
}
export interface FindOptions extends ReadOptions {
  readonly where?: ValueObject;
  readonly orderBy?: { readonly [field: string]: "asc" | "desc" | undefined };
}
export type ListOptions = FindOptions & PageOptions;
type AlsoPrivate = Pick<ReadOptions, "withPrivate">;
export type Group =
  | string
  | { readonly part: "day" | "week" | "month" | "year"; readonly of: string };
export type By = string | { readonly [part: string]: string | undefined };
export interface TallyOptions extends Pick<
  FindOptions,
  "where" | "language" | "fallback" | "withPrivate"
> {
  readonly by?: readonly By[];
}

/** What reading is called elsewhere. */
export const otherReads = {
  /** @deprecated */ find: "Use get({ slug }) for one, and list({ where, limit }) for several.",
  /** @deprecated */ findMany: "Use list({ where, limit }), or all({ where }) for every match.",
  /** @deprecated */ findOne: "Use get({ id }) or get({ slug }).",
  /** @deprecated */ findUnique: "Use get({ id }) or get({ slug }).",
  /** @deprecated */ findFirst: "Use list({ where, limit: 1 }), and take items[0].",
  /** @deprecated */ query: "Use list({ where, limit }).",
  /** @deprecated */ collect: "Use await all({ where }).",
  /** @deprecated */ paginate: "Use list({ limit, page, total: true }).",
  /** @deprecated */ groupBy: 'Use count({ by: ["status"] }), or sum("total", { by: ["status"] }).',
  /** @deprecated */ aggregate: 'Use sum("total"), or count({ where }).',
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

/** `site.data.<name>`, with the methods that this kind of collection has. */
export function collectionClient(scope: Scope, name: string) {
  const { made, moderated } = collectionOf(scope, name);
  if (made === "single") return singleClient(scope, name);
  const reads = readsOf(scope, name);
  if (made === "content")
    return {
      ...reads,
      left: leftOf(scope, name),
      drafts: draftsOf(scope, name),
      ...contentWrites,
    };
  return {
    ...reads,
    ...writesOf(scope, name),
    left: leftOf(scope, name),
    ...(moderated && { latest: readsOf(scope, name, { latest: true }) }),
  };
}

const contentWrites = {
  create: () => refuseToRun("createContent"),
  update: () => refuseToRun("changeContent"),
  upsert: () => refuseToRun("changeContent"),
  delete: () => refuseToRun("deleteContent"),
};

const reading = (scope: Scope, name: string, { language, fallback }: ReadOptions) => ({
  collection: collectionOf(scope, name).fullName,
  language: languageOf(scope, language),
  ...(fallback && { fallback }),
});
const chosenIn = (names: { readonly [name: string]: true | undefined }) =>
  Object.keys(names).filter((name) => names[name]);
const shaping = ({ include = {}, withPrivate = false, select = {}, currency }: ReadOptions) => {
  const selected = chosenIn(select);
  return {
    ...(currency !== undefined && { currency }),
    // As the types say, an empty one leaves nothing out.
    ...(selected.length > 0 && { select: selected }),
    include: chosenIn(include),
    withPrivate,
  };
};

export const orderFrom = ({ orderBy = {} }: Pick<FindOptions, "orderBy">) =>
  Object.entries(orderBy).flatMap(([field, order]) => (order ? [[field, order] as const] : []));

/** `version` says which one, of records that staff approve. */
function readsOf(scope: Scope, name: string, version: { readonly latest?: true } = {}) {
  const { fields, path } = collectionOf(scope, name);

  const read = async (options: FindOptions, listing: ReturnType<typeof listingOf>) =>
    showPage(
      await scope.ask("data.list", {
        ...reading(scope, name, options),
        ...version,
        ...shaping(options),
        where: encodeFilter(name, options.where ?? {}),
        orderBy: orderFrom(options),
        ...listing,
      }),
    );

  const tally = async (sum: string | null, options: TallyOptions) =>
    scope.ask("data.tally", {
      ...reading(scope, name, options),
      ...version,
      where: encodeFilter(name, options.where ?? {}),
      by: (options.by ?? []).flatMap((by): readonly Group[] =>
        by instanceof Object
          ? Object.entries(by).flatMap(([part, of]) =>
              // SAFETY: The types only let in these parts, and the Runtime names anything else.
              of ? [{ part: part as "month", of }] : [],
            )
          : [by],
      ),
      sum,
      withPrivate: options.withPrivate ?? false,
    });

  return {
    async get(key: ValueObject, options: ReadOptions = {}) {
      if (!(key instanceof Object)) refuseToRun("plainKey");
      const { id } = key;
      const isByKey = id === undefined;
      const asked = isByKey || isInQuery() ? withPage(scope, name, options) : options;
      const entry = await scope.ask("data.get", {
        ...reading(scope, name, options),
        ...version,
        ...shaping(asked),
        by: isByKey
          ? { key: encodeRecord(fields, key, { name, files: [] }) }
          : // SAFETY: The types only let in a text, and the Runtime names anything else.
            { id: id as string },
      });
      if (entry && path !== undefined) {
        const here = isByKey && addressAsked(scope, path, { ...entry, ...key }, options);
        const isTranslated = here && entry["language"] === here.language;
        noteHeadOf(entry, here && !isTranslated ? here.href : undefined);
        if (isTranslated) leaveOldAddress(entry, here.href);
      }
      return entry && asked !== options ? onlyChosen(entry, options) : entry;
    },
    list: async (options: ListOptions = {}) => read(options, listingOf(options)),
    all: (options: FindOptions = {}) => everything(name, (listing) => read(options, listing)),
    async count(options: TallyOptions = {}) {
      if (options.by)
        return (await tally(null, options)).map(({ group, count }) => ({ ...group, count }));
      return scope.ask("data.count", {
        ...reading(scope, name, options),
        ...version,
        where: encodeFilter(name, options.where ?? {}),
      });
    },
    async sum(field: string, options: TallyOptions = {}) {
      const rows = await tally(field, options);
      return options.by
        ? rows.map(({ group, count, sum }) => ({ ...group, count, sum }))
        : rows[0]?.sum;
    },
    ...otherNames(otherReads),
  };
}

function singleClient(scope: Scope, name: string) {
  const { fullName, path } = collectionOf(scope, name);
  return {
    async get(options: ReadOptions = {}) {
      const asked = withPage(scope, name, options);
      const entry = await scope.ask("data.get", {
        ...reading(scope, name, options),
        ...shaping(asked),
        by: { id: fullName },
      });
      if (path !== undefined) noteHeadOf(entry);
      return entry && asked !== options ? onlyChosen(entry, options) : entry;
    },
    drafts: draftOf(scope, name),
  };
}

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
const save = (
  scope: Scope,
  changes: readonly Change[],
  files: readonly File[],
  { withPrivate = false }: AlsoPrivate = {},
) => scope.ask("data.write", { changes, withPrivate }, files);

function writesOf(scope: Scope, name: string) {
  const changes = changesOf(scope, name);
  async function saveOne(
    prepare: (files: File[]) => Change,
    options?: AlsoPrivate,
  ): Promise<Value> {
    const files: File[] = [];
    const [saved] = await save(scope, [prepare(files)], files, options);
    return saved;
  }
  return {
    create: (values: ValueObject, options?: GivenId & AlsoPrivate) =>
      saveOne((files) => changes.create(values, options, files), options),
    update: (id: string, values: ValueObject, options?: Condition & AlsoPrivate) =>
      saveOne((files) => changes.update(id, values, options, files), options),
    upsert: (key: ValueObject, values: ValueObject, options?: AlsoPrivate) =>
      saveOne((files) => changes.upsert(key, values, files), options),
    async delete(id: string, options?: Parameters<typeof changes.delete>[1]) {
      await saveOne(() => changes.delete(id, options));
    },
    ...otherNames(otherWrites),
  };
}
