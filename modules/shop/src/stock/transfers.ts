import type { InputOf } from "@repo/module/contract";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { forStaff } from "../texts/staff/index.ts";
import { stockOnce } from "./actions.ts";
import { moveStock } from "./change.ts";
import { activeLocation, stockItem } from "./levels.ts";

const checkLines = (lines: readonly { readonly item: string }[]) =>
  new Set(lines.map((line) => line.item)).size === lines.length
    ? Effect.void
    : staffRefusal("invalid", forStaff.said("stock.twice"));

export const transfer = Effect.fn("stock.transfer")(function* ({
  id,
  from,
  to,
  lines,
  note,
}: InputOf<typeof stock, "transfer">) {
  const { sql } = yield* Database;
  yield* checkLines(lines);
  return yield* stockOnce(
    id,
    ["transfer", from, to, lines.map(({ item, units }) => [item, units]), note],
    Effect.gen(function* () {
      if (from === to) return yield* staffRefusal("invalid", forStaff.said("stock.sameLocation"));
      yield* activeLocation(from);
      yield* activeLocation(to);
      for (const { item, units } of lines) {
        const record = yield* stockItem(item);
        const source = record.levels.find((level) => level.location === from);
        if (
          !source ||
          source.available === null ||
          source.available < units ||
          record.free === null ||
          record.free - record.held < units
        )
          return yield* staffRefusal("condition", forStaff.said("stock.notFree"));
      }
      const row = {
        id,
        origin: from,
        destination: to,
        note: note ?? null,
        at: yield* Clock.currentTimeMillis,
        by: (yield* Call).staff?.name ?? null,
      };
      yield* sql`INSERT INTO shop_transfers ${sql.insert(row)}`;
      yield* sql`INSERT INTO shop_transfer_lines(transfer,item,units)
    SELECT ${id},value->>'item',value->>'units' FROM json_each(${JSON.stringify(lines)})`;
      yield* carryOut(
        yield* moveStock(
          lines.map(({ item, units }) => ({ variant: item, units: -units })),
          { reason: "transfer_out", location: from, once: id, note },
        ),
      );
    }),
    Effect.void,
  );
});

const readDestination = rowsOf(Schema.Struct({ destination: Schema.String }));
export const receiveTransfer = Effect.fn("stock.receiveTransfer")(function* ({
  id,
  once,
  lines,
  note,
}: InputOf<typeof stock, "receive_transfer">) {
  const { sql } = yield* Database;
  yield* checkLines(lines);
  return yield* stockOnce(
    once,
    [
      "receipt",
      id,
      lines.map(({ item, received, damaged, missing }) => [item, received, damaged, missing]),
      note,
    ],
    Effect.gen(function* () {
      const [transfer] = yield* readDestination(
        sql`SELECT destination FROM shop_transfers WHERE id=${id}`,
      );
      if (!transfer) return yield* staffRefusal("not_found", forStaff.said("stock.noTransfer"));
      for (const { item, received, damaged, missing } of lines) {
        const total = received + damaged + missing;
        if (!total) return yield* staffRefusal("invalid", forStaff.said("stock.noPieces"));
        const [updated] = yield* sql`UPDATE shop_transfer_lines SET received=received+${received},
      damaged=damaged+${damaged}, missing=missing+${missing}
      WHERE transfer=${id} AND item=${item} AND remaining>=${total} RETURNING item`;
        if (!updated) return yield* staffRefusal("condition", forStaff.said("stock.tooMany"));
      }
      yield* carryOut(
        yield* moveStock(
          lines.map(({ item, received }) => ({ variant: item, units: received })),
          { reason: "transfer_in", source: id, once, location: transfer.destination, note },
        ),
      );
    }),
    Effect.void,
  );
});

const readTransfers = rowsOf(
  Schema.Struct({
    id: Schema.String,
    origin: Schema.String,
    destination: Schema.String,
    note: Schema.NullOr(Schema.String),
    by: Schema.NullOr(Schema.String),
    at: Schema.Int,
    item: Schema.String,
    units: Schema.Int,
    received: Schema.Int,
    damaged: Schema.Int,
    missing: Schema.Int,
    remaining: Schema.Int,
  }),
);

const mostClosed = 100;

export const transfers = Effect.fn("stock.transfers")(function* ({
  item,
  id,
  closed = false,
}: InputOf<typeof stock, "transfers">) {
  const { sql } = yield* Database;
  const open = sql`SELECT transfer FROM shop_transfer_lines WHERE remaining>0`;
  const isWanted =
    id !== undefined
      ? sql`t.id=${id}`
      : item !== undefined
        ? sql`t.id IN (SELECT transfer FROM shop_transfer_lines WHERE item=${item})`
        : closed
          ? sql`t.id IN (SELECT id FROM shop_transfers WHERE id NOT IN (${open})
              ORDER BY at DESC,id LIMIT ${mostClosed})`
          : sql`t.id IN (${open})`;
  const rows =
    yield* readTransfers(sql`SELECT t.*,l.item,l.units,l.received,l.damaged,l.missing,l.remaining
    FROM shop_transfers t JOIN shop_transfer_lines l ON l.transfer=t.id
    WHERE ${isWanted} ORDER BY t.at DESC,t.id,l.item`);
  return [...Map.groupBy(rows, (row) => row.id)].map(([id, group]) => {
    const { origin, destination, at, note, by } = group[0]!;
    return {
      id,
      from: origin,
      to: destination,
      at,
      note,
      by,
      lines: group.map(({ item, units, received, damaged, missing, remaining }) => ({
        item,
        units,
        received,
        damaged,
        missing,
        remaining,
      })),
    };
  });
});
