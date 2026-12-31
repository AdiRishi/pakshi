import type { HiddenMoney, Json, WireDate, WireMoney } from "@repo/definition/wire";
import type { Field, Fields, Filled, Money, Read } from "@repo/module/site";
import type { RecordControls } from "@repo/staff-client";
import type * as ui from "@repo/ui/studio";
import type { ComponentType } from "react";

import type { StudioFiles } from "./define-site.ts";
import type { AnyContract, ModulePermissionOf } from "./definition/added-module.ts";
import type { PermissionOf, StudioCollection } from "./definition/permissions.ts";
import type { Register, RegisteredDefinition } from "./register.ts";

type Data = RegisteredDefinition["data"];
type Collection = StudioCollection<Data>;
type RecordCollection = {
  [K in Collection]: Data[K]["made"] extends "records" | "form" ? K : never;
}[Collection];
type Permission = PermissionOf<RegisteredDefinition>;

type Query<T> = {
  readonly data: T | undefined;
  readonly error: Error | null;
  readonly refetch: () => Promise<{ error: Error | null }>;
};

/** Studio sends datetimes as ISO strings in $date and hides amounts from people without payments.read. */
type Value<T> = T extends Date
  ? WireDate
  : T extends Money
    ? WireMoney | HiddenMoney
    : T extends string | number | boolean | null | readonly string[]
      ? T
      : Json;

type Values<F extends Fields, Whole extends boolean = false> = {
  readonly [K in keyof Read<F, true, Whole> as F[K] extends { staff: "hidden" } ? never : K]?: [
    Whole,
    F[K]["kind"],
  ] extends [true, "price" | "link"]
    ? Json
    : Value<Read<F, true, Whole>[K]>;
};

type Titles = readonly { collection: string; id: string; title: string }[];

type ReportRows<R> = {
  [D in Extract<R, { name: string; columns: Fields }> as D["name"]]: Values<D["columns"], true>;
};

type Reports = Register extends { reports: infer R }
  ? ReportRows<R>
  : Record<string, Readonly<Record<string, Json>>>;

type Editable = Field<
  "text" | "number" | "boolean" | "select",
  unknown,
  string | number | boolean
> & {
  readonly staff: "edit";
};
type Prefill<F extends Fields> = {
  readonly [K in keyof Filled<F> as F[K] extends Editable ? K : never]?: NonNullable<Filled<F>[K]>;
};

type Initial<I, Allowed> = I &
  Allowed & {
    readonly [K in keyof I]: K extends keyof Allowed ? NonNullable<Allowed[K]> : never;
  };

type ActionArgs<A, I> = A extends {
  collection: infer C extends RecordCollection;
  name: infer N extends string;
  input: infer F extends Fields;
}
  ? [collection: C, id: string, action: N, initial?: Initial<I, Prefill<F>>]
  : never;

type OpenAction<I> = Register extends { actions: infer A }
  ? ActionArgs<A, I>
  : [
      collection: RecordCollection,
      id: string,
      action: string,
      initial?: Readonly<Record<string, string | number | boolean>>,
    ];

/** A previous release can omit columns. Check them before using a row. */
export interface Report<Name extends keyof Reports> {
  readonly rows: readonly Reports[Name][];
  readonly titles: Titles;
  /** True if the report has more than the 1,000 rows Studio shows. */
  readonly isCut: boolean;
}

type Listed<N extends Collection> = {
  readonly id: string;
  readonly title: string;
  /** The fields in Studio's list. Content can have an unfinished draft. */
  readonly values: Values<Data[N]["fields"]>;
} & (N extends RecordCollection ? RecordControls : unknown);

interface List<N extends Collection> {
  /** For records, check `actions` on this version and `can` for edits on scoped collections. */
  readonly items: readonly Listed<N>[];
  readonly titles: Titles;
  readonly nextCursor: string | null;
  readonly total: number | null;
}

type StaffOperations<C extends AnyContract, Reads extends boolean> = {
  [K in keyof C["operations"]]: C["operations"][K] extends { who: { staff: object }; reads: Reads }
    ? K
    : never;
}[keyof C["operations"]] &
  string;

type ModuleInput<Operation> = Operation extends { input: { Encoded: infer I } }
  ? keyof I extends never
    ? Readonly<Record<string, never>>
    : I
  : never;

/** The same components, clock and language as in Studio. Only the frame sees this code. */
export interface StudioProps {
  readonly ui: typeof ui;
  readonly language: "en" | "fr";
  readonly timeZone: string;
  readonly staff: { readonly name: string; can(permission: Permission): boolean };
  /** Reads a site report with the current staff member's permissions. Rows use the report's column names. */
  useReport<N extends keyof Reports>(this: void, name: N): Query<Report<N>>;
  /** The same list as in Studio. Pass nextCursor as cursor for the next page. */
  useList<N extends Collection>(
    this: void,
    collection: N,
    options?: {
      readonly enabled?: boolean;
      readonly search?: string;
      readonly cursor?: string | null;
      readonly limit?: number;
      readonly total?: boolean;
      readonly language?: RegisteredDefinition["languages"][number];
      readonly where?: Partial<Record<keyof Data[N]["fields"], Json | undefined>>;
      readonly orderBy?: readonly (readonly [keyof Data[N]["fields"], "asc" | "desc"])[];
    },
  ): Query<List<N>>;
  /**
   * Opens the standard record. Pass the current filters to get them back in returnedFrom,
   * or an empty object to remember just the record.
   */
  openRecord(
    this: void,
    collection: RecordCollection,
    id: string,
    filters?: Readonly<Record<string, string>>,
  ): void;
  /** The record and filters on return to this visit. Studio keeps them in memory until then. */
  readonly returnedFrom?: {
    readonly collection: RecordCollection;
    readonly id: string;
    readonly filters: Readonly<Record<string, string>>;
  };
  /**
   * Asks Studio to show a record action for staff to review and submit. Prefill text, number,
   * boolean or single select fields. Studio refreshes the page's queries when the dialog closes.
   */
  openAction<const I extends object>(this: void, ...args: OpenAction<I>): void;
}

/**
 * In src/studio/<name>.tsx write `export default { label, needs, component } satisfies StudioPage`.
 * Write the label and permissions as literals so that the build can read them without running the page.
 * In studio.menu or a tile use `{ page: "<name>" }`. Studio shows the title and supplies its components.
 */
export interface StudioPage {
  readonly label: StudioFiles[string]["label"];
  readonly needs: "any staff" | Permission | readonly [Permission, ...Permission[]];
  readonly component: ComponentType<StudioProps>;
}

/** Default export of a module's "./studio/<name>". A query needs reads: true and who.staff in the contract. */
export interface ModulePage<C extends AnyContract> {
  readonly component: ComponentType<
    StudioProps & {
      readonly staff: { can(permission: ModulePermissionOf<C>): boolean };
      useQuery<K extends StaffOperations<C, true>>(
        this: void,
        operation: K,
        input: ModuleInput<C["operations"][K]>,
      ): Query<C["operations"][K] extends { output: { Encoded: infer O } } ? O : never>;
      /** Ask Studio to confirm the action and its input before submitting it as the current staff member. */
      openModuleAction<K extends StaffOperations<C, false>>(
        this: void,
        operation: K,
        input: ModuleInput<C["operations"][K]>,
      ): void;
    }
  >;
}
