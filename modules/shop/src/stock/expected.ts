import { nameOfThing } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  Database,
  isOneOf,
  mayDo,
  Refusal,
  type ReadThing,
  recorded,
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
import { stockDecision, stockOnce } from "./actions.ts";
import { allocation } from "./allocation.ts";
import { moveStock } from "./change.ts";
import { today } from "./free.ts";
import { activeLocation, stockItem } from "./levels.ts";
import { presentStanding, standingOf } from "./standing.ts";

const read = rowsOf(
  Schema.Struct({
    id: Schema.String,
    item: Schema.String,
    location: Schema.String,
    ordered: Schema.Int,
    partial: Schema.Int,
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

const chooseItem = staffRefusal("invalid", forStaff.said("stock.oneItem"));

export const expectStock = Effect.fn("stock.expect")(function* ({
  id,
  variant,
  item: asked,
  location = "main",
  day,
  units,
  note,
  sells,
}: InputOf<typeof stock, "expect">) {
  const { sql } = yield* Database;
  const item = asked ?? variant;
  if (!item || (asked !== undefined && variant !== undefined)) return yield* chooseItem;
  const decision = yield* stockDecision(id, [
    "expect",
    item,
    location,
    units,
    day,
    sells,
    note ?? null,
  ]);
  const isAsBefore = (before: NonNullable<Effect.Success<ReturnType<typeof delivery>>>) =>
    before.item === item &&
    before.location === location &&
    before.ordered === units &&
    before.day === day &&
    before.sells === sells &&
    before.note === (note ?? null);
  // Deliveries of earlier versions have only their row, which staff can have rescheduled since.
  const find = Effect.gen(function* () {
    const found = yield* decision.find;
    if (found) return found;
    const before = yield* delivery(id);
    return before && (isAsBefore(before) ? "same" : "other");
  });
  return yield* recorded({
    evidence: { ...decision, find, other: forStaff.said("stock.deliveryChanged") },
    repeat: Effect.void,
    perform: Effect.gen(function* () {
      if (variant !== undefined) {
        const [own] = yield* sql`SELECT 1 FROM shop_components WHERE variant=${variant}
      GROUP BY variant HAVING count(*)=1 AND item=variant AND units=1`;
        if (!own) return yield* chooseItem;
      }
      yield* activeLocation(location);
      const row = yield* stockItem(item);
      if (row.free === null)
        return yield* staffRefusal("condition", forStaff.said("stock.tracking"));
      if (day < (yield* today)) return yield* staffRefusal("invalid", forStaff.said("stock.past"));
      yield* sql`INSERT INTO shop_expected ${sql.insert({ id, item, location, day, ordered: units, note: note ?? null, sells: Number(sells) })}`;
    }),
  });
});

export const arrivals = Effect.fn("stock.arrive")(function* ({
  id,
  units,
  once,
  partial = false,
}: InputOf<typeof stock, "arrive">) {
  if (partial && (!once || !units))
    return yield* new Refusal({
      code: "invalid",
      message: "A partial receipt needs a positive quantity and its own key.",
    });
  const arrive = receiveDelivery({ id, units, partial, ...(once && { once }) });
  if (!once) return yield* arrive;
  return yield* stockOnce(once, ["arrival", id, units, partial], arrive, Effect.void);
});

const receiveDelivery = Effect.fnUntraced(function* ({
  id,
  units,
  once,
  partial,
}: InputOf<typeof stock, "arrive"> & { readonly partial: boolean }) {
  const { sql } = yield* Database;
  const row = yield* delivery(id);
  if (!row) return yield* changed;
  if (!once && row.received === units) return;
  if (row.received !== null || units > row.units || (partial && units === row.units))
    return yield* changed;
  if (partial) yield* sql`UPDATE shop_expected SET partial=partial+${units} WHERE id=${id}`;
  else yield* sql`UPDATE shop_expected SET received=${units} WHERE id=${id}`;
  if (!units) return;
  yield* carryOut(
    yield* moveStock([{ variant: row.item, units }], {
      reason: "received",
      location: row.location,
      note: row.note,
      source: id,
      ...(once && { once }),
    }),
  );
});

const readBuyers = rowsOf(
  Schema.Struct({ id: OrderRow.fields.id, name: Schema.String, number: Schema.String }),
);

export const expectedStock = Effect.fn("stock.expected")(function* ({
  variant,
  item,
}: InputOf<typeof stock, "expected">) {
  const { sql } = yield* Database;
  if ((variant === undefined) === (item === undefined)) return yield* chooseItem;
  const items =
    item !== undefined
      ? sql`SELECT ${item}`
      : sql`SELECT item FROM shop_components WHERE variant=${variant ?? null}`;
  const rows = yield* read(
    sql`SELECT * FROM shop_expected WHERE item IN (${items}) AND received IS NULL ORDER BY day, id`,
  );
  const { orders } = yield* allocation(items);
  const ids = [...orders.values()].flatMap((group) => [...group]);
  const { staff, release } = yield* Call;
  const canTell =
    ids.length > 0 && Boolean(release.definition.email) && mayDo(staff, "orders.fulfil");
  const buyers =
    ids.length && mayDo(staff, "orders.read")
      ? yield* readBuyers(
          sql`SELECT id, coalesce(name, '') AS name, reference AS number
            FROM shop_order_details WHERE ${isOneOf(sql, "id", ids)} ORDER BY shop_order_details.number`,
        )
      : [];
  const now = yield* today;
  return rows.map(({ id, item, location, day, units, note, sells }) => {
    const waiting = orders.get(id);
    return {
      id,
      item,
      location,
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
  const before = tellBuyers ? yield* allocation(sql`SELECT ${row.item}`) : null;
  yield* sql`UPDATE shop_expected SET day = ${day} WHERE id = ${id}`;
  if (!before) return;
  const after = yield* allocation(sql`SELECT ${row.item}`);
  const changedOrders = [...after.dates]
    .filter(([order, date]) => before.dates.get(order) !== date)
    .map(([order]) => order);
  if (!changedOrders.length) return;
  const readAffected = rowsOf(Schema.Struct({ order_id: Schema.String, variant: Schema.String }));
  const affected = yield* readAffected(sql`SELECT order_id,variant FROM shop_order_components
    WHERE item=${row.item} AND ${isOneOf(sql, "order_id", changedOrders)}`);
  for (const { order_id, variant } of affected)
    yield* yield* emailBuyer(order_id, { about: "expected", parcel: null, variant });
});

const readName = rowsOf(Schema.Struct({ name: Schema.NullOr(Schema.String) }));
const itemName = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [row] = yield* readName(sql`SELECT name FROM shop_items WHERE id=${id}`);
  return row?.name ?? id;
});

export const expectedThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof presentStanding>>, Call> | Database
> = Effect.fnUntraced(function* (input) {
  const row = yield* delivery(idIn(input));
  if (!row) return null;
  const { item, day, ordered, partial, received } = row;
  const [variant] = (yield* presentStanding([...(yield* standingOf([item])).values()])).items;
  return {
    kind: "stock",
    id: item,
    name: variant ? nameOfThing(variant) : yield* itemName(item),
    needs: "stock.edit",
    fields: {
      day: { label: forStaff.said("stock.day"), value: day },
      units: { label: forStaff.said("stock.units"), value: ordered },
      received: {
        label: forStaff.said("stock.received"),
        value: received === null && !partial ? null : partial + (received ?? 0),
      },
    },
  };
});
