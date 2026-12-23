import type { ContentApi } from "@repo/content-contract/site";

import { decodeEntry, encodeQuery, type Request } from "./transport.js";
import type { ContentClient, Options, ReferencesTo } from "./types.js";

export type {
  Collection,
  ContentApi as ContentBinding,
  ContentConfig,
  Entry,
  Field,
  FieldOptions,
  Fields,
  Page,
  Query,
  Values,
} from "@repo/content-contract/site";
export {
  blocks,
  boolean,
  collection,
  datetime,
  group,
  media,
  number,
  reference,
  richText,
  text,
} from "./fields.js";
export type { ContentClient, ContentEntry, Preview } from "./types.js";

export function content<const C extends Options>(
  options: C & {
    readonly defaultLocale: C["locales"][number];
    readonly collections: ReferencesTo<C>;
  },
): C & { readonly id: "content"; client(binding: ContentApi): ContentClient<C> };
export function content(options: Options) {
  const { collections } = options;
  return {
    ...options,
    id: "content" as const,
    client(binding: ContentApi) {
      function reader(name: string) {
        return {
          async get(id: string, query: Request = {}) {
            const entry = await binding.contentGet(name, id, encodeQuery(query));
            return entry && decodeEntry(collections, entry);
          },
          async list(query: Request = {}) {
            const page = await binding.contentList(name, encodeQuery(query));
            return { ...page, items: page.items.map((entry) => decodeEntry(collections, entry)) };
          },
        };
      }
      const readers = Object.keys(collections).map((name) => [name, reader(name)] as const);
      return {
        ...Object.fromEntries(readers),
        async preview(token: string, options?: { fallback?: boolean }) {
          const entry = await binding.contentPreview(token, options?.fallback);
          return entry && decodeEntry(collections, entry);
        },
      };
    },
  };
}
