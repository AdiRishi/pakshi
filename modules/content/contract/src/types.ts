export interface FieldOptions {
  /** Permanent storage key for a top-level field. Defaults to the field name. */
  readonly key?: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly localized?: boolean;
  readonly unique?: boolean;
}

export type Field = FieldOptions &
  (
    | { readonly type: "text"; readonly multiline?: boolean }
    | { readonly type: "datetime" }
    | { readonly type: "number" }
    | { readonly type: "boolean" }
    | { readonly type: "richText" }
    | { readonly type: "media" }
    | { readonly type: "reference"; readonly collection: string; readonly many?: boolean }
    | { readonly type: "group"; readonly fields: Fields }
    | { readonly type: "blocks"; readonly blocks: Readonly<Record<string, Fields>> }
  );

export interface Fields {
  readonly [key: string]: Field;
}

export interface Collection {
  readonly publishing: true;
  readonly label?: string;
  readonly fields: Fields;
  readonly indexes?: readonly (readonly string[])[];
}

export interface ContentConfig {
  readonly id: "content";
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly collections: Readonly<Record<string, Collection>>;
}

export type Value = string | number | boolean | null | readonly Value[] | Values;
export interface Values {
  readonly [key: string]: Value;
}

export interface Query {
  readonly locale?: string;
  readonly fallback?: boolean;
  readonly where?: Readonly<
    Record<
      string,
      string | number | boolean | { readonly gte?: string | number; readonly lte?: string | number }
    >
  >;
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
  readonly include?: Readonly<Record<string, boolean>>;
  readonly limit?: number;
  readonly cursor?: string;
}

export type Entry = {
  readonly previewImages?: Readonly<Record<string, { readonly src: string; readonly alt: string }>>;
  readonly collection: string;
  readonly id: string;
  readonly locale: string;
  readonly revision: string;
  readonly data: Values;
};

export interface Page {
  readonly items: readonly Entry[];
  readonly nextCursor: string | null;
}

export interface ContentApi {
  contentList(collection: string, query: Query): Promise<Page>;
  contentGet(collection: string, id: string, query: Query): Promise<Entry | null>;
  contentPreview(token: string, fallback?: boolean): Promise<Entry | null>;
}

export interface Decision {
  readonly id: string;
  readonly locale: string;
  readonly version: string;
}

export interface Draft extends Decision {
  readonly collection: string;
  readonly data: Values;
  readonly live: Entry | null;
  readonly updatedAt: number;
  readonly scheduledAt: number | null;
}

export interface Revision {
  readonly id: string;
  readonly locale: string;
  readonly data: Values;
  readonly createdAt: number;
  readonly action: "save" | "publish" | "withdraw" | "restore" | "schedule" | "cancel";
  readonly actor: string;
}

export interface Write {
  readonly id?: string;
  readonly locale: string;
  readonly version?: string;
  readonly data: Values;
}
export interface Schedule extends Decision {
  readonly at: number;
}
export interface Restore extends Decision {
  readonly revision: string;
}

export type Change =
  | { readonly status: "saved"; readonly draft: Draft }
  | { readonly status: "conflict" }
  | { readonly status: "invalid"; readonly errors: Readonly<Record<string, string>> }
  | { readonly status: "missing" };

export interface DraftPage {
  readonly items: readonly Draft[];
  readonly nextCursor: string | null;
}

export interface DraftQuery {
  readonly locale: string;
  readonly q?: string;
  readonly cursor?: string;
}

export interface PreviewGrant {
  readonly token: string;
  readonly url: string;
  readonly expiresAt: number;
}
