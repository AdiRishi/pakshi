import type {
  Change,
  ContentOptions,
  DraftPage,
  Draft,
  Entry,
  Page,
  SiteDeletion,
} from "@repo/content-contract/site";
import { encodeValues, type Encodable } from "@repo/fields/site";
import { largestPage, readAll } from "@repo/sdk-client";
import type { Connection } from "pakshi";

import { decodeDraft, decodeEntry, encodeQuery, type Request } from "./transport.js";

type Loose = Readonly<Record<string, Encodable>>;
interface InLanguage {
  readonly locale?: string;
}
interface Reviewed extends InLanguage {
  readonly version: string;
}

export function contentClient(
  connection: Connection,
  { collections, defaultLocale }: ContentOptions,
) {
  function collectionClient(collection: string) {
    const save = async (values: Loose, locale: string, rest: Loose = {}) => {
      const input = { collection, locale, values: encodeValues(values), ...rest };
      const result = await connection.invoke<Change>("save", input);
      return "draft" in result
        ? { ...result, draft: decodeDraft(collections, result.draft) }
        : result;
    };
    async function list(query: Request = {}) {
      const input = { collection, query: encodeQuery(collection, query) };
      const page = await connection.invoke<Page>("list", input);
      return { ...page, items: page.items.map((entry) => decodeEntry(collections, entry)) };
    }
    return {
      async get(id: string, query: Request = {}) {
        const input = { collection, id, query: encodeQuery(collection, query) };
        const entry = await connection.invoke<Entry | null>("get", input);
        return entry && decodeEntry(collections, entry);
      },
      list,
      all: (query?: Request) =>
        readAll((cursor) => list({ ...query, limit: largestPage, ...(cursor && { cursor }) })),
      delete: (id: string, { locale = defaultLocale, version }: Reviewed) =>
        connection.invoke<SiteDeletion>("delete", { collection, id, locale, version }),
      drafts: {
        async get(id: string, { locale = defaultLocale }: InLanguage = {}) {
          const draft = await connection.invoke<Draft | null>("draft", { collection, id, locale });
          return draft && decodeDraft(collections, draft);
        },
        async list({
          locale = defaultLocale,
          limit,
          cursor,
        }: InLanguage & { readonly limit?: number; readonly cursor?: string } = {}) {
          const page = await connection.invoke<DraftPage>("drafts", {
            collection,
            locale,
            limit,
            cursor,
          });
          return { ...page, items: page.items.map((draft) => decodeDraft(collections, draft)) };
        },
        create: (values: Loose, { locale = defaultLocale }: InLanguage = {}) =>
          save(values, locale),
        async createIfAbsent(
          key: string,
          values: Loose,
          { locale = defaultLocale }: InLanguage = {},
        ) {
          const result = await save(values, locale, { key });
          if (!("draft" in result)) return result;
          return { status: "saved", draft: result.draft, created: result.status === "saved" };
        },
        update: (
          id: string,
          { locale = defaultLocale, version, changes }: Reviewed & { readonly changes: Loose },
        ) => save(changes, locale, { target: { id, version } }),
      },
    };
  }
  return {
    ...Object.fromEntries(Object.keys(collections).map((name) => [name, collectionClient(name)])),
    async preview(token: string, { fallback = false }: { fallback?: boolean } = {}) {
      const entry = await connection.invoke<Entry | null>("preview", { token, fallback });
      return entry && decodeEntry(collections, entry);
    },
  };
}
