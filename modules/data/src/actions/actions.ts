import type { Area, Handlers } from "@repo/definition";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { conditionOf } from "../conditions/sql.ts";
import type { Collection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";

type Action = Handlers["actions"][number];

/** An extension's own handlers have its ID in front, as in "pakshi-seats|move". */
export const plainName = (listed: string) => listed.split("|").at(-1) ?? listed;

/** The site's own buttons for one collection. */
export const actionsOn = ({ name }: Collection, { actions }: Handlers): readonly Action[] =>
  actions.filter(({ collection }) => collection === name);

/** Who sees a report. */
export const areaOfReport = ({ needs = "records" }: Handlers["reports"][number]): Area => needs;

/** Selects which of the actions fit a row of the collection. `alias` is that row. */
export function fittingColumn(collection: Collection, handlers: Handlers, alias: string) {
  const actions = actionsOn(collection, handlers);
  const conditions = actions.flatMap(({ name, when }) =>
    when ? [`WHEN ${literal(name)} THEN ${conditionOf(collection, when, alias)}`] : [],
  );
  const names = literal(JSON.stringify(actions.map(({ name }) => name)));
  if (!conditions.length) return names;
  return `(SELECT json_group_array(value) FROM json_each(${names})
    WHERE CASE value ${conditions.join(" ")} ELSE 1 END)`;
}

const readNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

/** The names in that column. */
export const fittingIn = (value: string | number | null | undefined): readonly string[] =>
  Option.getOrElse(readNames(value), () => []);
