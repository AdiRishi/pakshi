import type { Json } from "@repo/definition/wire";

/** Values as they cross between the site and the Runtime, by the name of their field. */
export type Values = { readonly [field: string]: Json };

/**
 * Values as they are stored, by their key. Lists hold objects of the same kind. A picture is
 * `[id, alt]`, a formatted text `[document, words]`, a transcript `[file, lines, words]` and a price
 * a list of `[currency, amount]`: they aren't objects, because SQLite's `json_patch` would mix the old one with the new one.
 */
export type Stored = { readonly [key: string]: Json };
