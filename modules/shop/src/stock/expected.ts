import { nameOfThing } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  Database,
  isOneOf,
  mayDo,
  type ReadThing,
  rowsOf,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { OrderRow } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { idIn } from "../staff/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allocation } from "./allocation.ts";
import { moveStock } from "./change.ts";
import { requireOwnItems } from "./components.ts";
import { today } from "./free.ts";
import { presentStanding, standingOf } from "./standing.ts";

const read = rowsOf(
  Schema.Struct({
    id: Schema.String,
    variant: Schema.String,
    units: Schema.Int,
    day: Schema.String,
    note: Schema.NullOr(Schema.String),
    sells: Schema.BooleanFromBit,
    received: Schema.NullOr(Schema.Int),
  }),
);

const delivery = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [row] = yield* read(sql`SELECT * FROM shop_expected WHERE id = ${id}`);
  return row;
});

const changed = staffRefusal("condition", forStaff.said("stock.deliveryChanged"));

export const expectStock = Effect.fn("stock.expect")(function* ({
  id,
  variant,
  day,
  units,
  note,
  sells,
}: InputOf<typeof stock, "expect">) {
  const { sql } = yield* Database;
  const before = yield* delivery(id);
  if (before) {
    if (
      before.variant === variant &&
      before.units === units &&
      before.day === day &&
      before.sells === sells &&
      before.note === (note ?? null)
    )
      return;
    return yield* changed;
  }
  yield* requireOwnItems([variant]);
  const row = (yield* standingOf([variant])).get(variant);
  if (!row)
    return yield* staffRefusal("not_found", forStaff.said("stock.noVariant", { id: variant }));
  if (row.free === null) return yield* staffRefusal("condition", forStaff.said("stock.tracking"));
  if (day < (yield* today)) return yield* staffRefusal("invalid", forStaff.said("stock.past"));
  yield* sql`INSERT INTO shop_expected ${sql.insert({ id, variant, day, units, note: note ?? null, sells: Number(sells) })}`;
});

export const arrivals = Effect.fn("stock.arrive")(function* ({
  id,
  units,
}: InputOf<typeof stock, "arrive">) {
  const { sql } = yield* Database;
  const row = yield* delivery(id);
  if (row?.received === units) return;
  if (!row || row.received !== null || units > row.units) return yield* changed;
  const { variant, note } = row;
  yield* sql`UPDATE shop_expected SET received = ${units} WHERE id = ${id}`;
  if (!units) return;
  yield* sql`UPDATE shop_items SET counted = 1 WHERE id = ${variant}`;
  yield* carryOut(yield* moveStock([{ variant, units }], { reason: "received", note }));
});

const readBuyers = rowsOf(
  Schema.Struct({ id: OrderRow.fields.id, name: Schema.String, number: Schema.String }),
);

export const expectedStock = Effect.fn("stock.expected")(function* ({
  variant,
}: InputOf<typeof stock, "expected">) {
  const { sql } = yield* Database;
  const rows = yield* read(
    sql`SELECT * FROM shop_expected WHERE variant = ${variant} AND received IS NULL ORDER BY day, id`,
  );
  const { orders } = yield* allocation(sql`SELECT ${variant}`);
  const ids = [...orders.values()].flatMap((group) => [...group]);
  const { staff, release } = yield* Call;
  const canTell =
    ids.length > 0 && Boolean(release.definition.email) && mayDo(staff, "orders.fulfil");
  const buyers =
    ids.length && mayDo(staff, "orders.read")
      ? yield* readBuyers(
          sql`SELECT id, coalesce(name, '') AS name, cast(number AS TEXT) AS number
            FROM shop_orders WHERE ${isOneOf(sql, "id", ids)} ORDER BY shop_orders.number`,
        )
      : [];
  const now = yield* today;
  return rows.map(({ id, day, units, note, sells }) => {
    const waiting = orders.get(id);
    return {
      id,
      day,
      units,
      note,
      sells,
      canTell: sells && canTell,
      late: day < now,
      waiting: waiting?.size ?? 0,
      buyers: buyers.flatMap((buyer) =>
        waiting?.has(buyer.id) ? [{ number: buyer.number, name: buyer.name }] : [],
      ),
    };
  });
});

export const reschedule = Effect.fn("stock.reschedule")(function* ({
  id,
  from,
  day,
  tellBuyers,
}: InputOf<typeof stock, "reschedule">) {
  const { sql } = yield* Database;
  const row = yield* delivery(id);
  if (!row || row.received !== null) return yield* changed;
  if (row.day === day) return;
  if (row.day !== from) return yield* changed;
  if (day < (yield* today)) return yield* staffRefusal("invalid", forStaff.said("stock.past"));
  const { staff, release } = yield* Call;
  if (tellBuyers && (!mayDo(staff, "orders.fulfil") || !release.definition.email))
    return yield* staffRefusal("condition", forStaff.said("stock.noEmail"));
  const { variant } = row;
  const before = tellBuyers ? yield* allocation(sql`SELECT ${variant}`) : null;
  yield* sql`UPDATE shop_expected SET day = ${day} WHERE id = ${id}`;
  if (!before) return;
  const after = yield* allocation(sql`SELECT ${variant}`);
  for (const [order, date] of after.dates) {
    if (before.dates.get(order) !== date)
      yield* yield* emailBuyer(order, { about: "expected", parcel: null, variant });
  }
});

export const expectedThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof presentStanding>>, Call> | Database
> = Effect.fnUntraced(function* (input) {
  const row = yield* delivery(idIn(input));
  if (!row) return null;
  const { variant, day, units, received } = row;
  const [item] = (yield* presentStanding([...(yield* standingOf([variant])).values()])).items;
  return {
    kind: "stock",
    id: variant,
    name: item ? nameOfThing(item) : variant,
    needs: "stock.edit",
    fields: {
      day: { label: forStaff.said("stock.day"), value: day },
      units: { label: forStaff.said("stock.units"), value: units },
      received: { label: forStaff.said("stock.received"), value: received },
    },
  };
});
