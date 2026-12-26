import { PlaceSchema } from "@repo/addresses/schema";
import { addressLines } from "@repo/addresses/world";
import { thingOf } from "@repo/data";
import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import { type Json, wireDate, wireMoney } from "@repo/definition/wire";
import { Call, Database, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { nameOfCode } from "../rules/codes.ts";
import { forStaff } from "../texts/staff/index.ts";
import { showStock } from "./stock.ts";

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);
const readId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const idIn = (input: Json) => Option.getOrElse(readId(input), () => ({ id: "" })).id;
const timeOf = (at: number | null) => (at === null ? null : wireDate(new Date(at)));

const OrderRow = Schema.Struct({
  id: Schema.String,
  number: Schema.NullOr(Schema.Int),
  currency: Schema.String,
  account_id: Text,
  name: Text,
  email: Text,
  phone: Text,
  address: Schema.NullOr(Schema.fromJsonString(PlaceSchema)),
  tracking: Text,
  ready_at: Time,
  sent_at: Time,
  cancelled_at: Time,
  returned: Schema.Int,
  given_back: Schema.Int,
});

/** An order for the activity log. */
export const orderThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const id = idIn(input);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: OrderRow,
    execute: () => sql`SELECT o.id, number, currency, account_id, name, email, phone, address,
        coalesce(p.tracking, p.tracking_url) AS tracking, p.packed_at AS ready_at, p.sent_at, cancelled_at,
        (SELECT coalesce(sum(returned), 0) FROM shop_order_lines WHERE order_id = o.id) AS returned,
        (SELECT coalesce(sum(amount), 0) FROM shop_returns WHERE order_id = o.id) AS given_back
      FROM shop_orders o LEFT JOIN shop_parcels p ON p.order_id = o.id WHERE o.id = ${id}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "order",
    id,
    name: `#${row.number ?? ""}`,
    needs: "orders.read",
    accountId: row.account_id,
    fields: {
      ready: { label: forStaff.said("log.ready"), value: timeOf(row.ready_at) },
      sent: { label: forStaff.said("log.sent"), value: timeOf(row.sent_at) },
      cancelled: { label: forStaff.said("log.cancelled"), value: timeOf(row.cancelled_at) },
      tracking: { label: forStaff.said("log.tracking"), value: row.tracking },
      name: { label: forStaff.said("log.name"), value: row.name },
      email: { label: forStaff.said("log.email"), value: row.email },
      phone: { label: forStaff.said("log.phone"), value: row.phone },
      address: {
        label: forStaff.said("log.address"),
        value: row.address && addressLines(row.address, language).join(", "),
      },
      returned: {
        label: forStaff.said("log.returned"),
        value: row.returned,
      },
      givenBack: {
        label: forStaff.said("log.givenBack"),
        value: wireMoney(row.given_back, row.currency),
      },
    },
  };
});

const readChanges = Schema.decodeUnknownOption(
  Schema.Struct({
    changes: Schema.Array(Schema.Struct({ product: Schema.String, variant: Schema.String })),
  }),
);

/** The stock of what somebody counted. */
export const stockThing: ReadThing<Exclude<Effect.Services<ReturnType<typeof showStock>>, Call>> =
  Effect.fnUntraced(function* (input) {
    const { changes } = Option.getOrElse(readChanges(input), () => ({ changes: [] }));
    const wanted = new Set(changes.map(({ variant }) => variant));
    const products = [...new Set(changes.map(({ product }) => product))];
    const found = (yield* showStock({ products })).filter(({ variant }) => wanted.has(variant));
    const [first, ...others] = found;
    if (!first) return null;
    const name = nameOfThing(first);
    return {
      kind: "stock",
      id: others.length ? null : first.variant,
      name: others.length ? forStaff.said("log.andOthers", { thing: name }) : name,
      needs: "stock.edit",
      fields: Object.fromEntries(
        found.map((row) => [row.variant, { label: nameOfThing(row), value: row.stock }]),
      ),
    };
  });

const readCopy = Schema.decodeUnknownOption(Schema.Struct({ copy: Schema.String }));
export const copiedProductThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof thingOf>>, Call>
> = (input) =>
  thingOf({
    collection: productsCollection,
    id: Option.getOrElse(readCopy(input), () => ({ copy: "" })).copy,
  });

const DeliveryRow = Schema.Struct({
  name: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
  countries: Schema.fromJsonString(Schema.Array(Schema.String)),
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
    execute: () => sql`SELECT name, countries, currency, price, free_from FROM shop_deliveries
      WHERE id = ${id}`,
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
      countries: {
        label: forStaff.said("log.countries"),
        value: row.countries.join(", ") || null,
      },
      price: { label: forStaff.said("log.price"), value: wireMoney(row.price, row.currency) },
      freeFrom: {
        label: forStaff.said("log.freeFrom"),
        value: row.free_from === null ? null : wireMoney(row.free_from, row.currency),
      },
    },
  };
});

const CodeRow = Schema.Struct({
  currency: Schema.String,
  percent: Schema.NullOr(Schema.Int),
  amount: Schema.NullOr(Schema.Int),
  least: Schema.Int,
  starts: Time,
  ends: Time,
  most: Schema.NullOr(Schema.Int),
});
const readCode = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

export const codeThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const code = nameOfCode(Option.getOrElse(readCode(input), () => ({ code: "" })).code);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: CodeRow,
    execute: () => sql`SELECT currency, percent, amount, least, starts, ends, most FROM shop_codes
      WHERE code = ${code}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "code",
    id: code,
    name: code,
    needs: "prices.edit",
    fields: {
      percent: { label: forStaff.said("log.percent"), value: row.percent },
      amount: {
        label: forStaff.said("log.amount"),
        value: row.amount === null ? null : wireMoney(row.amount, row.currency),
      },
      least: {
        label: forStaff.said("log.least"),
        value: row.least === 0 ? null : wireMoney(row.least, row.currency),
      },
      starts: { label: forStaff.said("log.starts"), value: timeOf(row.starts) },
      ends: { label: forStaff.said("log.ends"), value: timeOf(row.ends) },
      most: { label: forStaff.said("log.most"), value: row.most },
    },
  };
});
