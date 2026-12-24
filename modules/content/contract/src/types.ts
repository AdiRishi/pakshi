import type { Fields, Label, Values } from "@repo/fields/site";

export type { Field, FieldOptions, Fields, Value, Values } from "@repo/fields/site";

// Type aliases stay assignable to JSON, which interfaces are not.
export type Collection = {
  readonly publishing: true;
  readonly label?: Label;
  readonly fields: Fields;
  readonly indexes?: readonly (readonly string[])[];
};

export type ContentOptions = {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly collections: Readonly<Record<string, Collection>>;
};

export type Query = {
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
};

export type PreviewImages = Readonly<
  Record<string, { readonly src: string; readonly alt: string }>
>;

export type Entry = {
  readonly previewImages?: PreviewImages;
  readonly collection: string;
  readonly id: string;
  readonly locale: string;
  readonly revision: string;
  readonly data: Values;
};

export type Page = {
  readonly items: readonly Entry[];
  readonly nextCursor: string | null;
};

export type Decision = {
  readonly id: string;
  readonly locale: string;
  readonly version: string;
};

export type Draft = Decision & {
  readonly collection: string;
  readonly data: Values;
  readonly live: Entry | null;
  readonly updatedAt: number;
  readonly scheduledAt: number | null;
};

export type Revision = {
  readonly id: string;
  readonly locale: string;
  readonly data: Values;
  readonly createdAt: number;
  readonly action: "save" | "publish" | "withdraw" | "restore" | "schedule" | "cancel";
  /** A staff member's ID, or "site" when the site's own code made the change. */
  readonly actor: string;
  /** Why Content cancelled a schedule by itself, by field, as in an invalid change. */
  readonly problems?: Readonly<Record<string, string>>;
};

/** `id` and `version` go together. Without them this creates an entry. */
export type Write = {
  readonly id?: string;
  readonly locale: string;
  readonly version?: string;
  readonly data: Values;
};
export type Schedule = Decision & { readonly at: number };
export type Restore = Decision & { readonly revision: string };

export type Change =
  | { readonly status: "saved"; readonly draft: Draft }
  | { readonly status: "invalid"; readonly errors: Readonly<Record<string, string>> }
  | { readonly status: "conflict" | "missing" }
  /** The key of a site's own draft already belongs to this one. */
  | { readonly status: "exists"; readonly draft: Draft };

/** Deleting an entry is refused while visitors can see it or something still points at it. */
export type Deletion =
  | { readonly status: "deleted" | "conflict" | "missing" }
  | { readonly status: "live"; readonly locales: readonly string[] }
  | {
      readonly status: "referenced";
      /** Up to 10 entries whose draft, schedule or live page points at this one. */
      readonly by: readonly {
        readonly collection: string;
        readonly id: string;
        readonly title: string;
      }[];
    };

/** Only staff decide what visitors see, so site code cannot delete what they scheduled. */
export type SiteDeletion =
  | Deletion
  | { readonly status: "scheduled"; readonly locales: readonly string[] };

/** What a staff client needs to build its forms. */
export type StaffConfig = Omit<ContentOptions, "collections"> & {
  readonly collections: Readonly<
    Record<
      string,
      Collection & {
        /** Send it back with every change, so a form that shows other fields is refused. */
        readonly fieldsVersion: string;
      }
    >
  >;
};

export type DraftPage = {
  readonly items: readonly Draft[];
  readonly nextCursor: string | null;
};

export type DraftQuery = {
  readonly locale: string;
  readonly q?: string;
  readonly limit?: number;
  readonly cursor?: string;
};

export type PreviewGrant = {
  readonly token: string;
  readonly url: string;
  readonly expiresAt: number;
};

/** What the site's own code sends to change a draft. */
export type SiteWrite = {
  readonly locale: string;
  readonly values: Values;
  /** The draft to change. A value of `null` clears a field and one left out stays as it is. */
  readonly target?: { readonly id: string; readonly version: string };
  /** Creates the draft once for this key. */
  readonly key?: string;
};
