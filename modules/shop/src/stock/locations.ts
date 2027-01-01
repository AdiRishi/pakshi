import { readPlace } from "@repo/addresses";
import { AddressSchema } from "@repo/addresses/schema";
import { placeForm } from "@repo/addresses/world";
import type { InputOf } from "@repo/module/contract";
import { Database, hash, recorded, rowsOf, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Location, type stock } from "../contract/stock.ts";
import { forStaff } from "../texts/staff/index.ts";
import { stockDecision } from "./actions.ts";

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

const addressParts = [
  "name",
  "line1",
  "line2",
  "city",
  "region",
  "postcode",
  "country",
  "phone",
] as const satisfies readonly (keyof NonNullable<Location["address"]>)[];

/** Saves it if nobody else has since the revision that they saw. */
const storeLocation = Effect.fnUntraced(function* (location: Location) {
  const { sql } = yield* Database;
  const { id, revision, name, address, active, pickup, instructions } = location;
  if (!active) {
    const [busy] =
      yield* sql`SELECT 1 WHERE EXISTS(SELECT 1 FROM shop_levels WHERE location=${id} AND on_shelf<>0)
      OR EXISTS(SELECT 1 FROM shop_transfers t JOIN shop_transfer_lines l ON l.transfer=t.id
        WHERE t.destination=${id} AND l.remaining>0)
      OR EXISTS(SELECT 1 FROM shop_expected WHERE location=${id} AND received IS NULL)`;
    if (busy) return yield* staffRefusal("condition", forStaff.said("stock.closeBusy"));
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
    return yield* staffRefusal("condition", forStaff.said("stock.locationChanged"));
  return { ...location, revision: row.revision };
});

export const saveLocation = Effect.fn("stock.saveLocation")(function* ({
  once,
  ...input
}: InputOf<typeof stock, "save_location">) {
  const { id, revision, name, active, pickup, instructions } = input;
  let { address } = input;
  if (id === "main" && !active)
    return yield* staffRefusal("invalid", forStaff.said("stock.mainOpen"));
  if (address) {
    const form = placeForm(address.country, yield* staffReader);
    const result = form && readPlace(form, address);
    if (!result || Object.keys(result.mistakes).length)
      return yield* staffRefusal("invalid", forStaff.said("stock.address"));
    address = { ...address, ...result.place };
  } else if (pickup) {
    return yield* staffRefusal("invalid", forStaff.said("stock.pickupAddress"));
  }
  const location = { ...input, address };
  if (once === undefined) return yield* storeLocation(location);
  // The address can name a person, so the proof has only a digest of it.
  const details = yield* hash(
    once,
    JSON.stringify([
      name,
      address && addressParts.map((part) => address[part]),
      pickup,
      instructions,
      active,
    ]),
  );
  const decision = yield* stockDecision(once, ["location", id, revision, details]);
  return yield* recorded({
    evidence: { ...decision, other: forStaff.said("stock.locationOnce") },
    repeat: Effect.succeed({ ...location, revision: revision + 1 }),
    perform: storeLocation(location),
  });
});
