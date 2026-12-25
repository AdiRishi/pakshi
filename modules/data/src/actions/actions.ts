import type { Handlers } from "@repo/definition";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { conditionOf } from "../conditions/sql.ts";
import type { Collection } from "../schema/layout.ts";

type Action = Handlers["actions"][number];

/** An extension's own handlers have its ID in front, as in "pakshi-seats|move". */
export const plainName = (listed: string) => listed.split("|").at(-1) ?? listed;

/** The site's own buttons for one collection. */
export const actionsOn = ({ name }: Collection, { actions }: Handlers): readonly Action[] =>
  actions.filter(({ collection }) => collection === name);

/** Selects which of the actions fit a row of the collection. `alias` is that row. */
export function fittingColumn(collection: Collection, handlers: Handlers, alias: string) {
  const fitting = actionsOn(collection, handlers).map(({ name, when }) => {
    const text = `'${name.replaceAll("'", "''")}'`;
    return when
      ? `SELECT ${text} AS name WHERE ${conditionOf(collection, when, alias)}`
      : `SELECT ${text} AS name`;
  });
  return fitting.length
    ? `(SELECT json_group_array(name) FROM (${fitting.join(" UNION ALL ")}))`
    : "'[]'";
}

const readNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

/** The names in that column. */
export const fittingIn = (value: string | number | null | undefined): readonly string[] =>
  Option.getOrElse(readNames(value), () => []);
