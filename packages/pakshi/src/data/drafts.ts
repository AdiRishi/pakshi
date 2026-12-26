import { otherNames, refuseToRun, type ValueObject } from "@repo/module/site";

import { collectionOf, languageOf, type Scope } from "../scope.ts";
import { type FindOptions, orderFrom, otherReads, otherWrites } from "./client.ts";
import { encodeFilter, encodeRecord } from "./encode.ts";
import { everything, listingOf, type PageOptions, showPage } from "./pages.ts";

export interface DraftOptions {
  readonly language?: string;
  readonly withPrivate?: boolean;
}
export type By = { readonly id: string } | { readonly key: string };

/** What publishing is called. Only staff do it. */
export const publishing = {
  /** @deprecated */ publish: "Only staff publish, in Studio. Your draft waits for them there.",
  /** @deprecated */ unpublish: "Only staff take something off the website, in Studio.",
  /** @deprecated */ schedule: "Only staff plan when something goes online, in Studio.",
} as const;
export const otherDraftWrites = {
  /** @deprecated */ upsert:
    'Use create({ ... }, { key: "press:42" }). The same key finds the same draft.',
} as const;

const asked = (scope: Scope, name: string, { language, withPrivate = false }: DraftOptions) => ({
  collection: collectionOf(scope, name).fullName,
  language: languageOf(scope, language),
  withPrivate,
});

function reading(scope: Scope, name: string) {
  return async (by: By, options: DraftOptions = {}) =>
    scope.ask("drafts.get", { ...asked(scope, name, options), by });
}

function writing(scope: Scope, name: string) {
  const { fields } = collectionOf(scope, name);
  return async (by: By | null, values: ValueObject, options: DraftOptions = {}) => {
    const files: File[] = [];
    const encoded = encodeRecord(fields, values, { name, files });
    return scope.ask("drafts.save", { ...asked(scope, name, options), by, values: encoded }, files);
  };
}

/** `site.system.data.<name>.drafts` of content. */
export function draftsOf(scope: Scope, name: string) {
  if (scope.actor === "visitor") return draftsOfVisitor;
  const save = writing(scope, name);
  const read = async (options: FindOptions & DraftOptions, listing: ReturnType<typeof listingOf>) =>
    showPage(
      await scope.ask("drafts.list", {
        ...asked(scope, name, options),
        where: encodeFilter(name, options.where ?? {}),
        orderBy: orderFrom(options),
        ...listing,
      }),
    );
  return {
    create: async (
      values: ValueObject,
      { key, ...options }: DraftOptions & { key?: string } = {},
    ) => save(key === undefined ? null : { key }, values, options),
    update: async (id: string, values: ValueObject, options?: DraftOptions) =>
      save({ id }, values, options),
    get: reading(scope, name),
    list: async (options: FindOptions & PageOptions = {}) => read(options, listingOf(options)),
    all: (options: FindOptions = {}) => everything(name, (listing) => read(options, listing)),
    async delete(id: string) {
      await scope.ask("drafts.delete", { collection: collectionOf(scope, name).fullName, id });
    },
    ...otherNames(otherReads),
    ...otherNames(otherWrites),
    ...otherNames(otherDraftWrites),
    ...otherNames(publishing),
  };
}

/** The same for a single, which always exists. */
export function draftOf(scope: Scope, name: string) {
  if (scope.actor === "visitor") return draftsOfVisitor;
  const id = collectionOf(scope, name).fullName;
  const get = reading(scope, name);
  const save = writing(scope, name);
  return {
    get: async (options?: DraftOptions) => get({ id }, options),
    update: async (values: ValueObject, options?: DraftOptions) => save({ id }, values, options),
    ...otherNames(publishing),
  };
}

const refuse = () => refuseToRun("draftsOfVisitor");
const draftsOfVisitor = {
  create: refuse,
  update: refuse,
  get: refuse,
  list: refuse,
  all: refuse,
  delete: refuse,
};
