import * as Schema from "effect/Schema";

import { May, Name, Names, Path, PermissionSchema } from "../shared-schema.ts";
import { WireMoney, WireText } from "../wire/wire-schema.ts";
import { decimalPlaces } from "./plain-rules.ts";

const optional = Schema.optionalKey;

const named = {
  label: optional(Schema.String),
  /** The name that the field had when it was new. Its values are kept under that one. */
  renamedFrom: optional(Name),
};
/** What nearly every field can say about itself. */
const common = {
  ...named,
  help: optional(Schema.String),
  optional: optional(Schema.Boolean),
  private: optional(Schema.Boolean),
  /** In a collection: what staff may do with it in Studio. Without it, they edit it. */
  staff: optional(May),
  /**
   * In accounts: what the person may do with it themselves. Without it, they edit it. In a form,
   * "hidden" keeps it from whoever fills that in.
   */
  visitor: optional(May),
  /** For a field of an account: only staff with this may change it, and the person never does. */
  changeNeeds: optional(PermissionSchema),
};
const { private: _, ...withoutPrivate } = common;
const { visitor: __, ...forAccount } = withoutPrivate;
const translated = { translated: optional(Schema.Boolean) };
/** What staff read for each block. One that isn't here is called after its name. */
const blockOptions = {
  labels: optional(Schema.Record(Name, Schema.String)),
  versions: optional(
    Schema.Record(
      Name,
      Schema.Struct({
        of: Name,
        number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)),
      }),
    ),
  ),
};

/** An interface, because a field can hold others and a type can't be worked out from itself. */
export interface Fields {
  readonly [name: string]: FieldDefinition;
}
export const FieldsSchema: Schema.Codec<Fields> = Schema.Record(
  Name,
  Schema.suspend((): Schema.Codec<FieldDefinition> => Field),
);
const BlockTypes = Schema.Record(Name, FieldsSchema);

const kind = <const Kind extends string, const Rest extends Schema.Struct.Fields>(
  name: Kind,
  rest: Rest,
) => Schema.Struct({ kind: Schema.Literal(name), ...rest });

const Field = Schema.Union([
  kind("text", {
    ...common,
    ...translated,
    /** One text, or one for each language of a field that is `translated`. */
    default: optional(Schema.Union([Schema.String, Schema.Record(Name, Schema.String)])),
    multiline: optional(Schema.Boolean),
    format: optional(Schema.Literals(["email", "url", "phone"])),
    maxLength: optional(Schema.Int),
  }),
  kind("slug", {
    ...named,
    ...translated,
    from: Name,
    /** The reference to the page above, whose slug comes first, as in "about/team". */
    under: optional(Name),
  }),
  kind("richText", {
    ...common,
    ...translated,
    ...blockOptions,
    /** One text, or one for each language, as in a "text". */
    default: optional(Schema.Union([WireText, Schema.Record(Name, WireText)])),
    blocks: optional(BlockTypes),
  }),
  kind("number", {
    ...common,
    default: optional(Schema.Finite),
    min: optional(Schema.Finite),
    max: optional(Schema.Finite),
    decimals: optional(Schema.Int.check(Schema.isBetween(decimalPlaces))),
  }),
  kind("money", { ...common, currency: Name, default: optional(WireMoney) }),
  /** One amount that is in one of several currencies, such as the total of an order. */
  kind("amount", { ...common, currencies: Names, default: optional(WireMoney) }),
  /** What something costs, with one amount for each currency. */
  kind("price", { ...withoutPrivate, currencies: Names }),
  kind("boolean", { ...common, default: optional(Schema.Boolean) }),
  kind("date", { ...common, default: optional(Schema.String) }),
  kind("datetime", common),
  /** A time of day, such as "18:30". */
  kind("time", { ...common, default: optional(Schema.String) }),
  kind("select", {
    ...common,
    options: Names,
    many: optional(Schema.Boolean),
    /** The most that can be chosen, with `many`. */
    max: optional(Schema.Int),
    default: optional(Schema.Union([Schema.String, Names])),
  }),
  kind("image", common),
  kind("file", { ...common, types: optional(Names), maxMb: optional(Schema.Finite) }),
  /** A page of the site, or any other address. */
  kind("link", common),
  kind("transcript", { ...common, ...translated, from: optional(Name) }),
  kind("reference", {
    ...common,
    to: Name,
    many: optional(Schema.Boolean),
    /** The most that can be chosen, with `many`. */
    max: optional(Schema.Int),
    whenDeleted: optional(Schema.Literals(["refuse", "delete", "clear"])),
  }),
  /** A person with an account, by their ID. */
  kind("account", forAccount),
  kind("privateLink", { ...named, path: Path }),
  /** Where somebody lives or a parcel goes. */
  kind("address", common),
  /** Whatever the site's code keeps there. Nobody types it. */
  kind("json", common),
  /** Fields that belong together, with one value each. */
  kind("group", { ...common, fields: FieldsSchema }),
  kind("list", {
    ...common,
    /** Each language has its own list. Without it, a text in an item can still be translated. */
    ...translated,
    fields: FieldsSchema,
    min: optional(Schema.Int),
    max: optional(Schema.Int),
  }),
  kind("blocks", { ...common, ...translated, ...blockOptions, types: BlockTypes }),
]);
export type FieldDefinition = typeof Field.Type;
