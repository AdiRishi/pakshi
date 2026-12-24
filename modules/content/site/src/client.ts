import type {
  Change,
  ContentOptions,
  Deletion,
  DraftPage,
  Draft,
  Entry,
  Page,
} from "@repo/content-contract/site";
import { encodeValues, type Encodable } from "@repo/fields/site";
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
    const change = async (operation: string, input: Loose) => {
      const result = await connection.invoke<Change>(operation, { collection, ...input });
      return "draft" in result
        ? { ...result, draft: decodeDraft(collections, result.draft) }
        : result;
    };
    const decide =
      (action: "publish" | "withdraw") =>
      (id: string, { locale = defaultLocale, version }: Reviewed) =>
        change(action, { id, locale, version });
    const save = (values: Loose, locale: string, rest: Loose = {}) =>
      change("save", { locale, values: encodeValues(values), ...rest });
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
      publish: decide("publish"),
      withdraw: decide("withdraw"),
      delete: (id: string, { locale = defaultLocale, version }: Reviewed) =>
        connection.invoke<Deletion>("delete", { collection, id, locale, version }),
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
