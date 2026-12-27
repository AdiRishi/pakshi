import { checkRows, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/** Something that a product or an order is found by. */
export interface Term {
  readonly text: string;
  /** Longer terms that begin with it count too, because somebody may still be typing. */
  readonly isStart: boolean;
  /** Others that are as good, such as digits that can be a number or a part of a phone number. */
  readonly or?: readonly Term[];
}

/** Where the terms are, and whose they are. */
interface Terms {
  /** What follows FROM, with a WHERE. */
  readonly rows: Statement<object>;
  /** The column with the ID of whatever has the term. */
  readonly owner: Statement<object>;
  /** The same ID in the query around it. */
  readonly of: Statement<object>;
}

const isLike = (sql: SqlClient, { text, isStart, or = [] }: Term): Statement<object> =>
  sql`${sql.or([
    isStart ? sql`(term >= ${text} AND term <= ${`${text}\u{10FFFF}`})` : sql`term = ${text}`,
    ...or.map((other) => isLike(sql, other)),
  ])}`;

const checkCounts = checkRows(Schema.Struct({ count: Schema.Int }));
const few = 1000;
/** More words than this find nothing else, and each costs a look. */
const mostTerms = 8;

/**
 * Finds what has all of these terms. If few things have one of them, `where` starts from those, and
 * the query around it has to sort them. Otherwise the newest ones fill a page soon, so that query
 * walks through them in its own order. SQLite can't know which one is quicker.
 */
export const havingAll = Effect.fnUntraced(function* (
  terms: readonly Term[],
  { rows, owner, of }: Terms,
) {
  const { sql, batch } = yield* Database;
  const wanted = terms
    .toSorted((one, other) => other.text.length - one.text.length)
    .slice(0, mostTerms)
    .map((term) => isLike(sql, term));
  if (!wanted.length) return { where: sql`1`, isShort: false };
  const counted = yield* batch(
    wanted.map(
      (term) => sql`SELECT count(*) AS count FROM
        (SELECT 1 FROM ${rows} AND ${term} LIMIT ${few})`,
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  const counts = (yield* checkCounts(counted.flat())).map(({ count }) => count);
  const least = Math.min(...counts);
  const rarest = least < few ? counts.indexOf(least) : -1;
  return {
    where: sql.and(
      wanted.map((term, index) =>
        index === rarest
          ? sql`${of} IN (SELECT ${owner} FROM ${rows} AND ${term})`
          : sql`EXISTS (SELECT 1 FROM ${rows} AND ${owner} = ${of} AND ${term})`,
      ),
    ),
    isShort: rarest >= 0,
  };
});
