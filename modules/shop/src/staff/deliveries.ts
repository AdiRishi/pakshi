import { wireMoney } from "@repo/definition/wire";
import { Call, Database, type ReadThing, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { StaffInput } from "../contract/staff.ts";
import { listDeliveries, listZones } from "../delivery/rows.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { maybeMinor, minorOf } from "./amounts.ts";
import { idIn } from "./thing.ts";

export const showDeliveries = Effect.fnUntraced(function* () {
  const { currency } = yield* shopOfSite;
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  return (yield* listDeliveries(currency)).map(
    ({ id, name, help, goes_to: goesTo, not_to: notTo, collects, price, free_from: freeFrom }) => ({
      id,
      name,
      help,
      goesTo,
      notTo,
      collects,
      price: money(price),
      freeFrom: freeFrom === null ? null : money(freeFrom),
    }),
  );
});

export const saveDelivery = Effect.fnUntraced(function* (input: StaffInput<"shop.save_delivery">) {
  const { sql } = yield* Database;
  const { currency, deliverTo } = yield* shopOfSite;
  const [first] = (yield* Call).release.definition.languages;
  if (!input.name[first]?.trim())
    return yield* staffRefusal("invalid", forStaff.said("delivery.name"));
  const known = new Set([...deliverTo, ...(yield* listZones).map(({ id }) => id)]);
  const isKnown = [...input.goesTo, ...input.notTo].every((place) => known.has(place));
  const goes = input.collects
    ? !input.goesTo.length && !input.notTo.length
    : input.goesTo.length > 0;
  if (!isKnown || !goes)
    return yield* staffRefusal("invalid", forStaff.said("delivery.place"), { fields: ["goesTo"] });
  const row = {
    name: JSON.stringify(input.name),
    help: JSON.stringify(input.help),
    goes_to: JSON.stringify(input.goesTo),
    not_to: JSON.stringify(input.notTo),
    collects: Number(input.collects),
    currency,
    price: yield* minorOf(input.price),
    free_from: yield* maybeMinor(input.freeFrom),
  };
  yield* sql`INSERT INTO shop_deliveries ${sql.insert({ id: input.id, ...row })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(row)}`;
  return null;
}, transaction);

export const deleteDelivery = Effect.fnUntraced(function* ({
  id,
}: StaffInput<"shop.delete_delivery">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM shop_deliveries WHERE id = ${id}`;
  return null;
});

const DeliveryRow = Schema.Struct({
  name: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
  places: Schema.fromJsonString(Schema.Array(Schema.String)),
  currency: Schema.String,
  price: Schema.Int,
  free_from: Schema.NullOr(Schema.Int),
});

export const deliveryThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const id = idIn(input);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: DeliveryRow,
    execute: () => sql`SELECT name, currency, price, free_from,
      (SELECT json_group_array(coalesce(z.name, wanted.value)) FROM json_each(goes_to) wanted
        LEFT JOIN shop_zones z ON z.id = wanted.value) AS places
      FROM shop_deliveries WHERE id = ${id}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  const name = row.name[language] ?? "";
  return {
    kind: "delivery",
    id,
    name,
    needs: "settings.edit",
    fields: {
      name: { label: forStaff.said("log.name"), value: name },
      places: { label: forStaff.said("log.places"), value: row.places.join(", ") || null },
      price: { label: forStaff.said("log.price"), value: wireMoney(row.price, row.currency) },
      freeFrom: {
        label: forStaff.said("log.freeFrom"),
        value: row.free_from === null ? null : wireMoney(row.free_from, row.currency),
      },
    },
  };
});
