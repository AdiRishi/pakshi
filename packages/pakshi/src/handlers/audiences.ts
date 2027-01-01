import type { PressedBy } from "@repo/definition";
import { type Json, ownerOf } from "@repo/definition/wire";
import type {
  Checked,
  Collections,
  Fields,
  Filled,
  ReadOne,
  ValueObject,
  WhereOf,
} from "@repo/module/site";

import { readsOf } from "../data/client.ts";
import { decodeObject, isObject } from "../data/decode.ts";
import { encodeFilter } from "../data/encode.ts";
import type { FieldsBeside } from "../definition/mistakes.ts";
import type {
  NeedsOf,
  PermissionOf,
  StaffNeeds,
  StudioCollection,
} from "../definition/permissions.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import type { Scope } from "../scope.ts";
import { type StaffMember, staffMemberOf } from "./staff.ts";

type Sources<D extends Collections> = {
  [N in StudioCollection<D>]: D[N]["made"] extends "records" | "form" ? N : never;
}[StudioCollection<D>];

type Visible<C extends Collections[string]> = Omit<C, "fields"> & {
  readonly fields: {
    [
      K in keyof C["fields"] as C["fields"][K] extends { staff: "read" | "edit"; private: false }
        ? K
        : never
    ]: C["fields"][K];
  };
};

type DestinationField<F extends Fields> = {
  [K in keyof F]: F[K] extends { kind: "account" } | { kind: "text"; format: "email" } ? K : never;
}[keyof F] &
  string;

type To<C extends Collections[string]> =
  | DestinationField<Visible<C>["fields"]>
  | (C extends { owned: true } ? "accountId" : never);

type WithDestination<D extends Collections> = {
  [N in Sources<D>]: [To<D[N]>] extends [never] ? never : N;
}[Sources<D>];

type AudienceData<D extends Collections> = {
  readonly [N in Sources<D>]: {
    all<const W extends WhereOf<Visible<D[N]>>>(options?: {
      readonly where?: W & Checked<W, WhereOf<Visible<D[N]>>>;
    }): AsyncIterable<ReadOne<Visible<D[N]>, false, string, false>>;
  };
};

type Destination =
  | { readonly email: string; readonly accountId?: never }
  | { readonly accountId: string; readonly email?: never };

type Destinations = readonly Destination[] | AsyncIterable<Destination>;

type Recipients<Input, Data, P extends string> = (call: {
  readonly input: Input;
  readonly staff: StaffMember<P>;
  readonly data: Data;
}) => Destinations | Promise<Destinations>;

type Options<S extends SiteDefinition, P, I extends Fields> = {
  readonly label: string;
  readonly needs: P & NeedsOf<S, P>;
  readonly input?: FieldsBeside<Pick<S["data"], StudioCollection<S["data"]>>, I>;
};

export interface Audiences<S extends SiteDefinition> {
  /** Choose one email field, account field or record owner for every matching record. */
  audience<
    const N extends WithDestination<S["data"]>,
    const I extends Fields = {},
    const W extends WhereOf<Visible<S["data"][N]>> = WhereOf<Visible<S["data"][N]>>,
    const P extends string | readonly string[] = StaffNeeds<S>,
  >(
    name: string,
    options: Options<S, P, I> & {
      readonly collection: N;
      readonly to: To<S["data"][NoInfer<N>]>;
      readonly where: (call: {
        readonly input: Filled<I>;
      }) => W & Checked<W, WhereOf<Visible<S["data"][N]>>>;
      readonly recipients?: never;
    },
  ): void;
  /** Return or yield destinations. Selection can run more than once, so only read data here. */
  audience<const I extends Fields = {}, const P extends string | readonly string[] = StaffNeeds<S>>(
    name: string,
    options: Options<S, P, I> & {
      readonly collection?: never;
      readonly to?: never;
      readonly where?: never;
      readonly recipients: Recipients<Filled<I>, AudienceData<S["data"]>, PermissionOf<S>>;
    },
  ): void;
}

interface Reader {
  readonly [collection: string]: {
    all(options?: { readonly where?: ValueObject }): AsyncIterable<ValueObject>;
  };
}

type ByCollection = { readonly where: (call: { readonly input: ValueObject }) => ValueObject };
type Custom = { readonly recipients: Recipients<ValueObject, Reader, string> };

export type AudienceSelector = { readonly scope: Scope } & (
  | ({ readonly kind: "collection"; readonly collection: string } & ByCollection)
  | ({ readonly kind: "custom" } & Custom)
);

export type WrittenAudience = {
  readonly label: string;
  readonly needs: string | readonly string[];
  readonly input?: Fields;
} & (
  | (ByCollection & {
      readonly collection: string;
      readonly to: string;
      readonly recipients?: never;
    })
  | (Custom & { readonly collection?: never; readonly where?: never; readonly to?: never })
);

function reader(scope: Scope): Reader {
  return Object.fromEntries(
    Object.entries(scope.definition.collections).flatMap(([full, collection]) => {
      const { name, extension } = ownerOf(full);
      if (
        extension !== scope.extension ||
        collection.staff === "hidden" ||
        (collection.made !== "form" && collection.made !== "records")
      )
        return [];
      const { all } = readsOf(scope, name);
      // An async selector would await the ordinary list and stop at 1,000 rows.
      const rows: Reader[string] = {
        async *all(options) {
          yield* all(options);
        },
      };
      return [[name, rows]];
    }),
  );
}

/** A single handler reply must fit in memory. Never return a partial selection. */
const mostRecipients = 10_000;

export async function selectRecipients(selector: AudienceSelector, by: PressedBy, opened: Json) {
  if (!isObject(opened) || !isObject(opened.input) || typeof opened.email !== "string")
    throw new Error("The Runtime didn't open this audience.");
  const input = decodeObject(opened.input);
  if (selector.kind === "collection")
    return { where: encodeFilter(selector.collection, selector.where({ input })) };
  const { scope } = selector;
  const { id, name, permissions } = by;
  const staff = staffMemberOf(scope, { id, name, permissions, email: opened.email });
  const found = selector.recipients({ input, data: reader(scope), staff });
  const recipients: Destination[] = [];
  for await (const one of Symbol.asyncIterator in found ? found : await found) {
    if (recipients.length === mostRecipients)
      throw new Error("An email audience can't return more than 10,000 recipients at once.");
    recipients.push(one);
  }
  return { recipients };
}
