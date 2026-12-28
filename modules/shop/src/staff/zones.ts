import { placeForm } from "@repo/addresses/world";
import { readerOf, type Said } from "@repo/definition/texts";
import {
  Call,
  Database,
  type ReadThing,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { listZones, writeZone } from "../delivery/rows.ts";
import { markets } from "../prices/markets.ts";
import { readPostcodes } from "../rules/postcodes.ts";
import { forStaff } from "../texts/staff/index.ts";
import { idIn } from "./thing.ts";

export const showZones = Effect.fnUntraced(function* () {
  return yield* listZones;
});

const wrong = (field: keyof StaffInput<"shop.save_zone">, says: Said) =>
  staffRefusal("invalid", says, { fields: [field] });

export const saveZone = Effect.fnUntraced(function* (input: StaffInput<"shop.save_zone">) {
  const { sql } = yield* Database;
  const deliverTo = (yield* markets()).flatMap((market) => market.countries);
  const { id, countries, regions } = input;
  const name = input.name.trim();
  if (!name) return yield* wrong("name", forStaff.said("zone.name"));
  const [country = "", ...others] = countries;
  if (!country || !countries.every((one) => deliverTo.includes(one)))
    return yield* wrong("countries", forStaff.said("zone.country"));
  if (others.length && (regions.length || input.postcodes.length))
    return yield* wrong("countries", forStaff.said("zone.one"));
  // Only the codes and the postcodes count here, and those are the same in every language.
  const form = placeForm(country, readerOf("en", {}));
  if (!regions.every((region) => form?.regions.some(({ code }) => code === region)))
    return yield* wrong("regions", forStaff.said("zone.region"));
  const postcodes = yield* Effect.forEach(input.postcodes, (typed) => {
    const read = form ? readPostcodes(form, typed) : null;
    return read === null
      ? wrong("postcodes", forStaff.said("zone.postcode", { typed }))
      : Effect.succeed(read);
  });
  const row = writeZone({ name, countries, regions, postcodes: [...new Set(postcodes)] });
  yield* sql`INSERT INTO shop_zones ${sql.insert({ id, ...row })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(row)}`;
  return null;
});

const readDelivery = rowsOf(Schema.Struct({ name: Schema.NullOr(Schema.String) }));

export const deleteZone = Effect.fnUntraced(function* ({ id }: StaffInput<"shop.delete_zone">) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const [used] = yield* readDelivery(sql`SELECT name ->> ${language} AS name FROM shop_deliveries
    WHERE EXISTS (SELECT 1 FROM json_each(goes_to) WHERE value = ${id})
      OR EXISTS (SELECT 1 FROM json_each(not_to) WHERE value = ${id})`);
  if (used)
    return yield* staffRefusal(
      "condition",
      forStaff.said("zone.used", { delivery: used.name ?? "" }),
    );
  yield* sql`DELETE FROM shop_zones WHERE id = ${id}`;
  return null;
}, transaction);

export const zoneThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const zone = (yield* listZones).find(({ id }) => id === idIn(input));
  if (!zone) return null;
  const { id, name, countries, regions, postcodes } = zone;
  const listed = (names: readonly string[]) => names.join(", ") || null;
  return {
    kind: "zone",
    id,
    name,
    needs: "settings.edit",
    fields: {
      name: { label: forStaff.said("log.name"), value: name },
      countries: { label: forStaff.said("log.countries"), value: listed(countries) },
      regions: { label: forStaff.said("log.regions"), value: listed(regions) },
      postcodes: { label: forStaff.said("log.postcodes"), value: listed(postcodes) },
    },
  };
});
