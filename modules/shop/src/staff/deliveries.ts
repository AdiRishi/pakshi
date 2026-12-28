import { moneyText } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import {
  isOneOf,
  Call,
  Database,
  type ReadThing,
  rowsOf,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { termOf } from "../catalogue/terms.ts";
import type { DeliveryInput } from "../contract/staff/deliveries.ts";
import { findSender } from "../couriers/rows.ts";
import {
  type DeliveryRow,
  listDeliveries,
  listZones,
  serves,
  writeDelivery,
} from "../delivery/rows.ts";
import { marketById } from "../prices/markets.ts";
import { goUp } from "../rules/delivery-price.ts";
import { tagsIn } from "../rules/tags.ts";
import { locationById } from "../stock/locations.ts";
import { forStaff } from "../texts/staff/index.ts";
import { maybeMinor, minorOf } from "./amounts.ts";
import { idIn } from "./thing.ts";

export const showDeliveries = Effect.fnUntraced(function* ({
  market,
}: DeliveryInput<"deliveries">) {
  const selected = yield* marketById(market);
  const { currency } = selected;
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  const priceOf = ({ priced_by: by, steps, grams_without: gramsWithout }: DeliveryRow) => {
    if (by === "order") return { by, price: money(steps[0]?.price ?? 0) };
    if (by === "weight") {
      const priced = steps.map(({ upTo, price }) => ({ upTo, price: money(price) }));
      return { by, steps: priced, gramsWithout };
    }
    const priced = steps.map(({ upTo, price }) => ({
      upTo: upTo === null ? null : money(upTo),
      price: money(price),
    }));
    return { by, steps: priced };
  };
  return (yield* listDeliveries(selected)).map((row) => ({
    id: row.id,
    name: row.name,
    help: row.help,
    goesTo: row.goes_to,
    notTo: row.not_to,
    collects: row.collects,
    location: row.location,
    carrier: row.carrier,
    price: priceOf(row),
    freeFrom: row.free_from === null ? null : money(row.free_from),
    notFor: row.not_for,
  }));
});

/** The steps in smallest units. What has one price has one step. */
const stepsOf = Effect.fnUntraced(function* (
  price: DeliveryInput<"save_delivery">["price"],
  currency: string,
) {
  if (price.by === "order") return [{ upTo: null, price: yield* minorOf(price.price, currency) }];
  const steps =
    price.by === "weight"
      ? yield* Effect.forEach(price.steps, ({ upTo, price: one }) =>
          Effect.map(minorOf(one, currency), (minor) => ({ upTo, price: minor })),
        )
      : yield* Effect.forEach(price.steps, ({ upTo, price: one }) =>
          Effect.all({ upTo: maybeMinor(upTo, currency), price: minorOf(one, currency) }),
        );
  if (goUp(steps)) return steps;
  return yield* staffRefusal("invalid", forStaff.said("delivery.steps"), { fields: ["steps"] });
});

export const saveDelivery = Effect.fnUntraced(function* (input: DeliveryInput<"save_delivery">) {
  const { sql } = yield* Database;
  const { id: market, currency, countries: deliverTo } = yield* marketById(input.market);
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
  if (input.location) {
    const location = yield* locationById(input.location);
    if (!serves(location, input.collects))
      return yield* staffRefusal("invalid", forStaff.said("delivery.location"), {
        fields: ["location"],
      });
  }
  if (input.carrier) {
    const { courier, box } = input.carrier;
    const { sender, boxes } = yield* findSender;
    const enabled = (yield* Call).release.definition.shop?.couriers;
    if (
      input.collects ||
      !enabled ||
      !Object.hasOwn(enabled, courier) ||
      !sender ||
      !boxes.some((one) => one.id === box)
    )
      return yield* staffRefusal("invalid", forStaff.said("delivery.carrier"), {
        fields: ["carrier"],
      });
  }
  const row = writeDelivery({
    name: input.name,
    help: input.help,
    goes_to: input.goesTo,
    not_to: input.notTo,
    collects: input.collects,
    location: input.location ?? null,
    carrier: input.carrier ?? null,
    market,
    currency,
    priced_by: input.price.by,
    steps: yield* stepsOf(input.price, currency),
    grams_without: input.price.by === "weight" ? input.price.gramsWithout : 0,
    free_from: yield* maybeMinor(input.freeFrom, currency),
    not_for: tagsIn(input.notFor.join(",")),
  });
  const saved = yield* sql`INSERT INTO shop_deliveries ${sql.insert({ id: input.id, ...row })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(row)} WHERE market = ${market} RETURNING id`;
  if (!saved.length) return yield* staffRefusal("condition", forStaff.said("delivery.market"));
  return null;
});

const mostTagged = 1000;
const readTagged = rowsOf(Schema.Struct({ products: Schema.Int }));

export const countTagged = Effect.fnUntraced(function* ({ tags }: DeliveryInput<"count_tagged">) {
  const { sql } = yield* Database;
  const languages = (yield* Call).release.definition.languages;
  return yield* Effect.forEach(tagsIn(tags.join(",")), (tag) =>
    Effect.map(
      readTagged(sql`SELECT count(*) AS products FROM (SELECT DISTINCT product
        FROM shop_terms WHERE ${isOneOf(sql, "language", languages)}
          AND term = ${termOf.tag(tag)} LIMIT ${mostTagged})`),
      ([row]) => ({ tag, products: row?.products ?? 0 }),
    ),
  );
});

export const deleteDelivery = Effect.fnUntraced(function* ({
  id,
}: DeliveryInput<"delete_delivery">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM shop_deliveries WHERE id = ${id}`;
  return null;
});

const readCurrency = rowsOf(Schema.Struct({ id: Schema.String, currency: Schema.String }));
export const deliveryThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [known] = yield* readCurrency(
    sql`SELECT market AS id, currency FROM shop_deliveries WHERE id = ${idIn(input)}`,
  );
  if (!known) return null;
  const { currency } = known;
  const [language] = (yield* Call).release.definition.languages;
  const id = idIn(input);
  const row = (yield* listDeliveries(known)).find((one) => one.id === id);
  if (!row) return null;
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone.name]));
  const named = (places: readonly string[]) =>
    places.map((place) => zones.get(place) ?? place).join(", ") || null;
  const limitOf = (upTo: number) =>
    row.priced_by === "weight" ? `≤ ${upTo} g` : `≤ ${moneyText(upTo, currency, language)}`;
  const name = row.name[language] ?? "";
  return {
    kind: "delivery",
    id,
    name,
    needs: "settings.edit",
    fields: {
      name: { label: forStaff.said("log.name"), value: name },
      location: { label: forStaff.said("log.location"), value: row.location },
      goesTo: { label: forStaff.said("log.places"), value: named(row.goes_to) },
      notTo: { label: forStaff.said("log.notTo"), value: named(row.not_to) },
      ...Object.fromEntries(
        row.steps.map(({ upTo, price }) => [
          `price ${upTo}`,
          {
            label: forStaff.said("log.price"),
            ...(upTo !== null && { of: limitOf(upTo) }),
            value: wireMoney(price, currency),
          },
        ]),
      ),
      freeFrom: {
        label: forStaff.said("log.freeFrom"),
        value: row.free_from === null ? null : wireMoney(row.free_from, currency),
      },
      notFor: { label: forStaff.said("log.notFor"), value: row.not_for.join(", ") || null },
    },
  };
});
