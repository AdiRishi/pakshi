import type { Place } from "@repo/addresses";
import { PlaceSchema } from "@repo/addresses/schema";
import { addressLines } from "@repo/addresses/world";
import { sumOf } from "@repo/definition/numbers/server";
import { taxTotal } from "@repo/invoices/amounts";
import { AppliedRate, BusinessBuyer, WhyNoTax } from "@repo/invoices/contract";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { OptionsText } from "../catalogue/options.ts";
import { Postage } from "../contract/couriers.ts";
import { DraftQuote } from "../contract/drafts.ts";
import type { Order } from "../contract/index.ts";
import type { ListedOrder } from "../contract/orders.ts";
import { Location } from "../contract/stock.ts";
import { Components, TaxTerms } from "../contract/taxes.ts";
import type { Pool } from "../rules/books.ts";
import { fulfilmentStates } from "../rules/order.ts";

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);

export const BillingText = Schema.NullOr(Schema.fromJsonString(BusinessBuyer));
export const writeBilling = Schema.encodeSync(BillingText);

const AddressText = Schema.fromJsonString(PlaceSchema);
export const writeAddress = Schema.encodeSync(AddressText);

export const presentAddress = (place: Place | null, name: string | null, locale: string) =>
  place && { ...place, lines: addressLines({ ...place, name: name ?? "" }, locale) };

const PreviousQuote = Schema.fromJsonString(DraftQuote);
export const writePreviousQuote = Schema.encodeSync(PreviousQuote);
const PostageText = Schema.fromJsonString(Postage);
export const writePostage = Schema.encodeSync(PostageText);
const LocationText = Schema.fromJsonString(Location);
export const writeLocation = Schema.encodeSync(LocationText);
const TaxTermsText = Schema.fromJsonString(TaxTerms);
const RateText = Schema.fromJsonString(AppliedRate);
export const writeTaxTerms = Schema.encodeSync(TaxTermsText);
export const writeRateSource = Schema.encodeSync(RateText);
export const Taxes = Schema.fromJsonString(Components);
export const writeTaxes = Schema.encodeSync(Taxes);

export const OrderRow = Schema.Struct({
  revision: Schema.Int,
  staff_draft: Schema.BooleanFromBit,
  draft_deposit: Schema.NullOr(Schema.Int),
  draft_confirmation: Text,
  draft_previous: Schema.NullOr(PreviousQuote),
  promotion_discount: Schema.Int,
  quote_id: Text,
  id: Schema.String,
  secret: Schema.String,
  link: Schema.String,
  /** `null` in a draft. */
  reference: Text,
  status: Schema.Literals(["draft", "placed", "cancelled"]),
  account_id: Text,
  /** Whose it is for staff. `null` in a draft, and once this person is erased. */
  person_id: Text,
  guest: Text,
  language: Schema.String,
  /** Whether the site named no language, so that the page has that of whoever reads it. */
  follows_browser: Schema.BooleanFromBit,
  return_to: Schema.String,
  came_from: Schema.String,
  email: Text,
  name: Text,
  phone: Text,
  recipient: Text,
  draft_billing: BillingText,
  address: Schema.NullOr(AddressText),
  country: Text,
  issuer_id: Text,
  tax_terms: Schema.NullOr(TaxTermsText),
  market: Schema.String,
  delivery_id: Text,
  delivery_location: Schema.NullOr(LocationText),
  delivery_help: Text,
  postage: Schema.NullOr(PostageText),
  collects: Schema.BooleanFromBit,
  currency: Schema.String,
  code: Text,
  fulfilment_state: Schema.Literals(fulfilmentStates),
  deposit: Schema.NullOr(Schema.Int),
  payment_id: Text,
  pay_by: Schema.Literals(["online", "cash"]),
  /** The smallest amount of cash that a courier takes. */
  cash_unit: Schema.Int,
  held_until: Time,
  pay_until: Time,
  updated_at: Schema.Int,
  placed_at: Time,
  paid_at: Time,
  /** A correction can clear paid_at, but the site has already heard order.paid. */
  paid_once: Schema.BooleanFromBit,
  released_at: Time,
  cancelled_at: Time,
  cancellation_approval: Text,
});
export type OrderRow = typeof OrderRow.Type;

export const recipientOf = ({ recipient, name }: Pick<OrderRow, "recipient" | "name">) =>
  recipient ?? name;

export const SaleLine = Schema.Struct({
  id: Schema.String,
  position: Schema.Int,
  /** `fee` is for the way to pay. */
  kind: Schema.Literals(["item", "delivery", "fee"]),
  product: Text,
  variant: Text,
  title: Schema.String,
  options: OptionsText,
  sku: Text,
  hs_code: Text,
  list_id: Text,
  quoted_waiting: Schema.Int,
  quoted_comes_on: Text,
  tax_class: Text,
  tax_rate: Schema.NullOr(RateText),
  quantity: Schema.Int,
  price: Schema.Int,
  amount: Schema.Int,
  discount: Schema.Int,
  value: Schema.Int,
  /** Full merchandise value for an exchange. Only the additional charge is in value. */
  exchange_value: Schema.NullOr(Schema.Int),
  taxes: Taxes,
  /** Why it has no tax. `null` if it has one, and in orders from before anybody said why. */
  no_tax: Schema.NullOr(WhyNoTax),
});
export type SaleLine = typeof SaleLine.Type;

export const LineRow = Schema.Struct({
  ...SaleLine.fields,
  order_id: Schema.String,
  on_slip: Schema.NullOr(Schema.Int),
  note: Schema.String,
  unbilled_value: Schema.Int,
  unbilled_taxes: Taxes,
  sent_value: Schema.Int,
  sent_taxes: Taxes,
  cancelled: Schema.Int,
  returned: Schema.Int,
  /** How many have left in parcels, also if the buyer gave them back since. */
  sent: Schema.Int,
  /** How many are in parcels that are back or lost, until staff have decided about them. */
  stranded: Schema.Int,
});
export type LineRow = typeof LineRow.Type;

export const poolHere = (line: LineRow): Pool => ({
  units: line.quantity - line.cancelled - line.sent,
  value: line.unbilled_value,
  taxes: line.unbilled_taxes,
});
export const poolOut = (line: LineRow): Pool => ({
  units: line.sent - line.returned,
  value: line.sent_value,
  taxes: line.sent_taxes,
});
export const writeHere = ({ value, taxes }: Pool) => ({
  unbilled_value: value,
  unbilled_taxes: writeTaxes(taxes),
});
export const writeOut = ({ value, taxes }: Pool) => ({
  sent_value: value,
  sent_taxes: writeTaxes(taxes),
});

export const itemsIn = <Line extends SaleLine>(lines: readonly Line[]) =>
  lines.filter(({ kind }) => kind === "item");

export const namedItems = (lines: readonly LineRow[]): ListedOrder["things"] =>
  lines.map(({ title, options, quantity }) => ({ title, options, quantity }));

/** What the agreed lines cost, including anything that came back since. */
export function costOf(lines: readonly SaleLine[]) {
  const sum = (of: (line: SaleLine) => number, some: readonly SaleLine[] = lines) =>
    sumOf(some.map(of));
  const items = itemsIn(lines);
  const delivery = lines.find(({ kind }) => kind === "delivery");
  const fee = lines.find(({ kind }) => kind === "fee") ?? null;
  const taxes = lines.flatMap((line) => line.taxes);
  return {
    subtotal: sum(({ amount }) => amount, items),
    discount: sum(({ discount }) => discount, items),
    delivery: { title: delivery?.title ?? "", price: delivery?.value ?? 0 },
    fee: fee && { title: fee.title, price: fee.value },
    total: sum(({ value }) => value),
    tax: taxes.length ? taxTotal(taxes) : null,
    taxes: [...Map.groupBy(taxes, ({ name, ppm }) => `${name}@${ppm}`).values()].flatMap((same) =>
      same.slice(0, 1).map(({ name, ppm }) => ({ name, ppm, amount: taxTotal(same) })),
    ),
  };
}

const decodeOrders = Schema.decodeUnknownEffect(Schema.Array(OrderRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));

/** One that staff may pack, because it is paid or because the buyer pays at the door. */
export type ReleasedOrder = OrderRow & { readonly released_at: number };
export const isReleased = (order: OrderRow): order is ReleasedOrder => order.released_at !== null;

export function statusOf(order: OrderRow): ListedOrder["status"] {
  const { status, fulfilment_state: state, collects } = order;
  if (status === "draft") return "started";
  if (status === "cancelled") return "cancelled";
  if (!isReleased(order)) return "unpaid";
  if (state === "part_sent") return "part_sent";
  if (state === "sent") return "sent";
  if (state === "stranded") return "not_delivered";
  if (state === "delivered") return collects ? "collected" : "delivered";
  if (!collects) return "to_send";
  return state === "packed" ? "ready" : "to_collect";
}

export function siteStatusOf(status: ListedOrder["status"], paid: boolean): Order["status"] {
  if (status === "started") return "paid";
  if (status === "unpaid") return paid ? "paid" : "unpaid";
  if (status === "to_send" || status === "to_collect" || status === "ready") {
    return paid ? "paid" : "placed";
  }
  return status;
}

export const findOrders = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT * FROM shop_order_details AS shop_orders WHERE ${where}`;
  return yield* Effect.orDie(decodeOrders(rows));
});

export const orderById = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [order] = yield* findOrders(sql`id = ${id}`);
  return order ?? null;
});

export const linesOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT l.* FROM json_each(${JSON.stringify(orders)}) wanted
    JOIN shop_order_lines l ON l.order_id = wanted.value WHERE l.kind <> 'removed' ORDER BY l.order_id, l.position`;
  return Map.groupBy(yield* Effect.orDie(decodeLines(rows)), (line) => line.order_id);
});

export const linesOfOrder = Effect.fnUntraced(function* (order: string) {
  return (yield* linesOf([order])).get(order) ?? [];
});

export const hereOf = ({ quantity, cancelled, sent, stranded }: LineRow) =>
  quantity - cancelled - sent - stranded;
export const withBuyer = ({ sent, returned }: LineRow) => sent - returned;

export const toSendOf = (
  { status }: Pick<OrderRow, "status">,
  lines: readonly LineRow[],
): readonly LineRow[] =>
  status === "placed"
    ? itemsIn(lines)
        .map((line) => ({ ...line, quantity: hereOf(line) }))
        .filter(({ quantity }) => quantity > 0)
    : [];

// Subtracting cancelled units would hide the contents of a cancelled order.
export const stillTheirs = (
  { status }: Pick<OrderRow, "status">,
  lines: readonly LineRow[],
): readonly LineRow[] =>
  itemsIn(lines)
    .map((line) => ({
      ...line,
      quantity: line.quantity - line.returned - (status === "cancelled" ? 0 : line.cancelled),
    }))
    .filter(({ quantity }) => quantity > 0);
