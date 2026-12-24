import type { Collection, Entry, Page } from "@repo/content-contract/site";
import type { Connection, PublishedClient, PublishingModule } from "pakshi";

import { decodeEntry, encodeQuery, type Request } from "./transport.js";
import type { ContentClient, ContentEntry, Options } from "./types.js";

export type {
  Collection,
  ContentConfig,
  Entry,
  Field,
  FieldOptions,
  Fields,
  Page,
  Query,
  Values,
} from "@repo/content-contract/site";
export type { ContentClient, ContentEntry, Preview } from "./types.js";

type Languages = Pick<Options, "locales" | "defaultLocale">;

type WithCollections<L, C> = L & { readonly collections: C };

type EntriesIn<C extends Options> = {
  readonly [Name in keyof C["collections"] & string]: ContentEntry<C, Name>;
};

/** Types `site.content` from the collections in `pakshi.config.ts`. */
export interface TypedContent<L extends Languages> extends PublishedClient {
  readonly client: this["collections"] extends Options["collections"]
    ? ContentClient<WithCollections<L, this["collections"]>>
    : never;
  readonly entries: this["collections"] extends Options["collections"]
    ? EntriesIn<WithCollections<L, this["collections"]>>
    : never;
}

/** Stores collections with `publishing: true`, in these languages. */
export function content<const L extends Languages>(
  languages: L & { readonly defaultLocale: L["locales"][number] },
): PublishingModule<TypedContent<L>>;
export function content(languages: Languages): PublishingModule {
  return {
    id: "content",
    publishes: true,
    withCollections: (collections) => ({
      ...languages,
      id: "content",
      collections,
      client: (connection) => contentClient(connection, collections),
    }),
  };
}

function contentClient(connection: Connection, collections: Readonly<Record<string, Collection>>) {
  function reader(collection: string) {
    return {
      async get(id: string, query: Request = {}) {
        const input = { collection, id, query: encodeQuery(query) };
        const entry = await connection.invoke<Entry | null>("get", input);
        return entry && decodeEntry(collections, entry);
      },
      async list(query: Request = {}) {
        const input = { collection, query: encodeQuery(query) };
        const page = await connection.invoke<Page>("list", input);
        return { ...page, items: page.items.map((entry) => decodeEntry(collections, entry)) };
      },
    };
  }
  return {
    ...Object.fromEntries(Object.keys(collections).map((name) => [name, reader(name)])),
    async preview(token: string, { fallback = false }: { fallback?: boolean } = {}) {
      const entry = await connection.invoke<Entry | null>("preview", { token, fallback });
      return entry && decodeEntry(collections, entry);
    },
  };
}
