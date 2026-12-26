import * as Schema from "effect/Schema";

import type { Permission } from "./site/permissions.ts";

export const Name = Schema.NonEmptyString;
export const Names = Schema.Array(Name);
export const Path = Schema.String.check(Schema.isStartingWith("/"));
export const PermissionSchema: Schema.Codec<Permission> = Schema.TemplateLiteral([
  Schema.String,
  ".",
  Schema.String,
]);

/** What somebody may do with a value: change it, only see it, or neither. */
export const May = Schema.Literals(["edit", "read", "hidden"]);

/**
 * A struct for a type that is written by hand, because an npm package shows it. A schema for the
 * whole type wouldn't notice that one of its optional keys is missing.
 */
export const structOf =
  <Written>() =>
  <const Keys extends { readonly [Key in keyof Required<Written>]: Schema.Codec<unknown> }>(
    keys: Keys,
  ) =>
    Schema.Struct(keys);
