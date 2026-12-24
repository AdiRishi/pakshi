import type { Collection, ContentOptions } from "@repo/content-contract/site";
import type { PublishedClient, PublishingModule } from "pakshi";

import { contentClient } from "./client.js";
import type { ContentClient, ContentEntry } from "./types.js";

export type {
  Collection,
  SiteDeletion as Deletion,
  Entry,
  Field,
  FieldOptions,
  Fields,
  Page,
  Query,
  Values,
} from "@repo/content-contract/site";
export type {
  ContentClient,
  ContentDraft,
  ContentEntry,
  Drafts,
  DraftChange,
  Preview,
} from "./types.js";

type Languages = Pick<ContentOptions, "locales" | "defaultLocale">;

type WithCollections<L, C> = L & { readonly collections: C };

type EntriesIn<C extends ContentOptions> = {
  readonly [Name in keyof C["collections"] & string]: ContentEntry<C, Name>;
};

/** Types `site.content` from the collections in `pakshi.config.ts`. */
export interface TypedContent<L extends Languages> extends PublishedClient {
  readonly client: this["collections"] extends Readonly<Record<string, Collection>>
    ? ContentClient<WithCollections<L, this["collections"]>>
    : never;
  readonly entries: this["collections"] extends Readonly<Record<string, Collection>>
    ? EntriesIn<WithCollections<L, this["collections"]>>
    : never;
}

/** Stores collections with `publishing: true`, in these languages. */
export function content<
  const L extends readonly [string, ...string[]],
  D extends L[number],
>(languages: {
  readonly locales: L;
  readonly defaultLocale: D & NoInfer<L[number]>;
}): PublishingModule<TypedContent<{ readonly locales: L; readonly defaultLocale: D }>>;
export function content(languages: Languages): PublishingModule {
  return {
    id: "content",
    publishes: true,
    withCollections: (collections) => {
      const options: ContentOptions = { ...languages, collections };
      return {
        id: "content",
        runtime: "@pakshi/content-runtime",
        options,
        client: (connection) => contentClient(connection, options),
      };
    },
  };
}
