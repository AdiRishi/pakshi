import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkLimit,
  checkRows,
  Database,
  isOneOf,
  pageSize,
  readPage,
  Refusal,
  rowsOf,
} from "@repo/module/runtime";
import { wordsOf } from "@repo/search";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { stock } from "../contract/stock.ts";
import { available } from "./free.ts";
import { stockReasons } from "./reasons.ts";
import { findStanding, presentStanding } from "./standing.ts";
import { stockSettings } from "./warnings.ts";

export const stockOf = Effect.fn("stock.of")(function* ({ products }: InputOf<typeof stock, "of">) {
  const { sql } = yield* Database;
  const { items, placeOf } = yield* presentStanding(
    yield* findStanding(isOneOf(sql, "v.product", products)),
  );
  return items.toSorted((one, other) => placeOf(one) - placeOf(other));
});

const checkVariants = checkRows(Schema.Struct({ id: Schema.String }));

const likeStart = (word: string) => `% ${word.replaceAll(/[%_\\]/gu, "\\$&")}%`;

export const listStock = Effect.fn("stock.list")(function* ({
  show,
  search,
  ...asked
}: InputOf<typeof stock, "list">) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const typed = search?.trim() ?? "";
  const words = wordsOf(typed, language);
  // Signs without a word find nothing.
  const isFound =
    typed && !words.length
      ? sql`0`
      : sql.and([
          sql`1`,
          ...words.map(
            (word) =>
              sql`found_by || ' ' || coalesce(barcode, '') LIKE ${likeStart(word)} ESCAPE '\\'`,
          ),
        ]);
  const isWanted = {
    expected: sql`id IN (SELECT c.variant FROM shop_components c JOIN shop_expected e ON e.item=c.item WHERE e.received IS NULL)`,
    all: sql`on_sale = 1`,
    out: sql`on_sale = 1 AND stock IS NOT NULL AND ${yield* available(true)} <= 0`,
    low: sql`on_sale = 1 AND stock IS NOT NULL AND (counted = 0 OR low_since IS NOT NULL)`,
    warnings: sql`on_sale = 1 AND stock IS NOT NULL AND low_since IS NOT NULL`,
  }[show];
  const [text, values] = sql`${isWanted} AND ${isFound}`.compile();
  const byName = [
    { value: "title COLLATE NOCASE", is: "text", direction: "asc" },
    { value: "product", is: "text", direction: "asc" },
    { value: "place", is: "number", direction: "asc" },
    { value: "id", is: "text", direction: "asc" },
  ] as const;
  const page = yield* readPage({
    limit: yield* checkLimit(asked.limit),
    cursor: asked.cursor,
    total: asked.total,
    columns: "id",
    from: "shop_variants v",
    where: { text, values },
    order:
      show === "all"
        ? byName
        : [
            { value: "counted", is: "number", direction: "asc" },
            { value: "stock", is: "number", direction: "asc" },
            ...byName,
          ],
    list: ["shop_variants", show, typed],
  });
  const ids = (yield* checkVariants(page.rows)).map(({ id }) => id);
  const { items } = yield* presentStanding(yield* findStanding(isOneOf(sql, "v.id", ids)));
  const byVariant = new Map(items.map((item) => [item.variant, item]));
  return {
    usual: (yield* stockSettings).low_at,
    items: ids.flatMap((id) => byVariant.get(id) ?? []),
    nextCursor: page.nextCursor,
    total: page.total,
    seen: page.seen,
  };
});

const readMoves = rowsOf(
  Schema.Struct({
    id: Schema.Int,
    item: Schema.String,
    location: Schema.NullOr(Schema.String),
    source: Schema.NullOr(Schema.String),
    reason: Schema.Literals(stockReasons),
    units: Schema.Int,
    free: Schema.NullOr(Schema.Int),
    order_id: Schema.NullOr(Schema.String),
    number: Schema.NullOr(Schema.Int),
    note: Schema.NullOr(Schema.String),
    at: Schema.Int,
    by: Schema.NullOr(Schema.String),
  }),
);

export const stockHistory = Effect.fn("stock.history")(function* ({
  variant,
  item,
  cursor,
}: InputOf<typeof stock, "history">) {
  const { sql } = yield* Database;
  if ((variant === undefined) === (item === undefined))
    return yield* new Refusal({
      code: "invalid",
      message: "Choose either a stock item or a variant.",
    });
  const rows =
    yield* readMoves(sql`SELECT m.id,m.item,m.location,m.source, m.reason, m.units, m.free, m.order_id, o.number,
      m.note, m.at, m.by
    FROM shop_stock_moves m LEFT JOIN shop_orders o ON o.id = m.order_id
    WHERE ${item !== undefined ? sql`m.item=${item}` : sql`m.item IN (SELECT item FROM shop_components WHERE variant=${variant ?? null})`} AND (${cursor} IS NULL OR m.id < ${cursor})
    ORDER BY m.id DESC LIMIT ${pageSize + 1}`);
  const items = rows.slice(0, pageSize);
  return {
    items: items.map(({ order_id: order, number, ...move }) => ({
      ...move,
      order: order === null ? null : { id: order, number: number === null ? null : String(number) },
    })),
    nextCursor: rows.length > pageSize ? (items.at(-1)?.id ?? null) : null,
  };
});
