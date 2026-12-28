import { readPlace } from "@repo/addresses";
import { AddressSchema } from "@repo/addresses/schema";
import { placeForm } from "@repo/addresses/world";
import { Database, Refusal, rowsOf, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Location } from "../contract/stock.ts";

const read = rowsOf(
  Schema.Struct({
    ...Location.fields,
    address: Schema.NullOr(Schema.fromJsonString(AddressSchema)),
    pickup: Schema.BooleanFromBit,
    active: Schema.BooleanFromBit,
  }),
);

export const readLocations = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* read(sql`SELECT * FROM shop_locations ORDER BY id <> 'main', name, id`);
});

export const locationById = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [location] = yield* read(sql`SELECT * FROM shop_locations WHERE id = ${id}`);
  return location ?? null;
});

export const saveLocation = Effect.fn("stock.saveLocation")(function* (input: Location) {
  const { sql } = yield* Database;
  const { id, revision, name, active, pickup, instructions } = input;
  if (!active) {
    const [busy] =
      yield* sql`SELECT 1 WHERE EXISTS(SELECT 1 FROM shop_levels WHERE location=${id} AND on_shelf<>0)
      OR EXISTS(SELECT 1 FROM shop_transfers t JOIN shop_transfer_lines l ON l.transfer=t.id
        WHERE t.destination=${id} AND l.remaining>0)
      OR EXISTS(SELECT 1 FROM shop_expected WHERE location=${id} AND received IS NULL)`;
    if (busy)
      return yield* new Refusal({
        code: "condition",
        message: "Move the stock and finish open deliveries before closing this location.",
      });
  }
  let { address } = input;
  if (id === "main" && !active)
    return yield* new Refusal({ code: "invalid", message: "Keep the main location active." });
  if (address) {
    const form = placeForm(address.country, yield* staffReader);
    const result = form && readPlace(form, address);
    if (!result || Object.keys(result.mistakes).length)
      return yield* new Refusal({ code: "invalid", message: "Check the location address." });
    address = { ...address, ...result.place };
  } else if (pickup) {
    return yield* new Refusal({ code: "invalid", message: "Add an address for pickup." });
  }
  const row = {
    name,
    address: address && JSON.stringify(address),
    pickup: Number(pickup),
    instructions,
    active: Number(active),
    revision: revision + 1,
  };
  const saved =
    revision === 0
      ? yield* sql`INSERT INTO shop_locations ${sql.insert({ id, ...row })} ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE shop_locations SET ${sql.update(row)} WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (!saved.length)
    return yield* new Refusal({
      code: "condition",
      message: "Reload this location before saving changes.",
    });
  return { ...input, address, revision: row.revision };
});
