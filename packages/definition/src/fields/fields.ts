import type { Permission } from "../site/permissions.ts";
import type { WireMoney } from "../wire/wire.ts";

interface Named {
  readonly label?: string;
  /** The name that the field had when it was new. Its values are kept under that one. */
  readonly renamedFrom?: string;
}
/** What somebody may do with a value: change it, only see it, or neither. */
export type May = "edit" | "read" | "hidden";

/** What every field can say about itself. */
interface Common extends Named {
  readonly help?: string;
  readonly optional?: boolean;
  readonly private?: boolean;
  /** In a collection: what staff may do with it in Studio. Without it, they edit it. */
  readonly staff?: May;
  /** In accounts: what the person may do with it themselves. Without it, they edit it. */
  readonly visitor?: May;
  /** For a field of an account: only staff with this may change it, and the person never does. */
  readonly changeNeeds?: Permission;
}

/** What staff read for each block. One that isn't here is called after its name. */
export type BlockLabels = { readonly [block: string]: string };

export type Fields = { readonly [name: string]: FieldDefinition };

export type FieldDefinition =
  | (Common & {
      readonly kind: "text";
      /** One text, or one for each language of a field that is `translated`. */
      readonly default?: string | { readonly [language: string]: string };
      readonly multiline?: boolean;
      readonly format?: "email" | "url" | "phone";
      readonly maxLength?: number;
      readonly translated?: boolean;
    })
  | (Named & {
      readonly kind: "slug";
      readonly from: string;
      readonly translated?: boolean;
    })
  | (Common & {
      readonly kind: "richText";
      readonly translated?: boolean;
      readonly blocks?: { readonly [name: string]: Fields };
      readonly labels?: BlockLabels;
    })
  | (Common & {
      readonly kind: "number";
      readonly default?: number;
      readonly min?: number;
      readonly max?: number;
      readonly decimals?: number;
    })
  | (Common & {
      readonly kind: "money";
      readonly currency: string;
      readonly default?: WireMoney;
    })
  /** One amount that is in one of several currencies, such as the total of an order. */
  | (Common & {
      readonly kind: "amount";
      readonly currencies: readonly string[];
      readonly default?: WireMoney;
    })
  /** What something costs, with one amount for each currency. */
  | (Omit<Common, "private"> & { readonly kind: "price"; readonly currencies: readonly string[] })
  | (Common & { readonly kind: "boolean"; readonly default?: boolean })
  | (Common & { readonly kind: "date"; readonly default?: string })
  | (Common & { readonly kind: "datetime" })
  /** A time of day, such as "18:30". */
  | (Common & { readonly kind: "time"; readonly default?: string })
  | (Common & {
      readonly kind: "select";
      readonly options: readonly string[];
      readonly many?: boolean;
      /** The most that can be chosen, with `many`. */
      readonly max?: number;
      readonly default?: string | readonly string[];
    })
  | (Common & { readonly kind: "image" })
  | (Common & {
      readonly kind: "file";
      readonly types?: readonly string[];
      readonly maxMb?: number;
    })
  | (Common & {
      readonly kind: "transcript";
      readonly from?: string;
      readonly translated?: boolean;
    })
  | (Common & {
      readonly kind: "reference";
      readonly to: string;
      readonly many?: boolean;
      /** The most that can be chosen, with `many`. */
      readonly max?: number;
      readonly whenDeleted?: "refuse" | "delete" | "clear";
    })
  /** A person with an account, by their ID. */
  | (Omit<Common, "private" | "visitor"> & { readonly kind: "account" })
  | (Named & { readonly kind: "privateLink"; readonly path: string })
  | (Common & {
      readonly kind: "list";
      readonly fields: Fields;
      readonly min?: number;
      readonly max?: number;
    })
  | (Common & {
      readonly kind: "blocks";
      readonly types: { readonly [name: string]: Fields };
      readonly labels?: BlockLabels;
    });

export type FieldKind = FieldDefinition["kind"];

/** The name under which the values of a field are kept, which stays when the field is renamed. */
export const storedName = (name: string, { renamedFrom = name }: FieldDefinition) => renamedFrom;
