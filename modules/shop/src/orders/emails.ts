import type { Place } from "@repo/addresses";
import { addressLines } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import type { EmailPart } from "@repo/definition/wire";
import { Call, Database, defineEmail, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { inLanguage, listDeliveries } from "../checkout/deliveries.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { costOf, findOrders, type LineRow, linesOf, type OrderRow, stillTheirs } from "./rows.ts";

/** What an email about an order says of it. */
interface OrderNews {
  readonly number: string;
  readonly name: string;
  readonly things: readonly {
    readonly title: string;
    readonly options: { readonly [name: string]: string };
    readonly quantity: number;
  }[];
}

interface ParcelNews extends OrderNews {
  readonly address: Place | null;
  readonly tracking: string | null;
  readonly trackingUrl: string | null;
}
interface PickUpNews extends OrderNews {
  /** Where the buyer comes for it, and when. */
  readonly place: string;
}

const newsOf = ({ number, name }: OrderRow, lines: readonly LineRow[]) => {
  const things = stillTheirs(lines);
  return {
    number: String(number),
    name: name ?? "",
    things: things.map(({ title, options, quantity }) => ({ title, options, quantity })),
  } satisfies OrderNews;
};

const linesIn = Effect.fnUntraced(function* ({ id }: OrderRow) {
  return (yield* linesOf([id])).get(id) ?? [];
});

export const orderNews = Effect.fnUntraced(function* (order: OrderRow) {
  return newsOf(order, yield* linesIn(order));
});

export const sentNews = Effect.fnUntraced(function* (order: OrderRow) {
  return {
    ...(yield* orderNews(order)),
    address: order.address,
    tracking: order.tracking,
    trackingUrl: order.tracking_url,
  };
});

/** Where the buyer comes for it, and when, as staff say it now. */
export const placeOf = Effect.fnUntraced(function* (order: OrderRow, delivery: string) {
  const ways = yield* listDeliveries(order.currency);
  const [first] = (yield* Call).release.definition.languages;
  const help = ways.find(({ id }) => id === order.delivery_id)?.help ?? {};
  return [delivery, inLanguage(help, order.language, first)].filter(Boolean).join("\n");
});

export const readyNews = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = yield* linesIn(order);
  const { title } = costOf(lines).delivery;
  return { ...newsOf(order, lines), place: yield* placeOf(order, title) };
});

/** The address as its country writes it. Nothing for an order without one. */
export const whereItGoes = (
  address: Place | null,
  name: string,
  reader: Reader,
): readonly EmailPart[] =>
  address
    ? [
        {
          facts: [
            [
              forVisitors.in(reader)("mail.to"),
              addressLines({ ...address, name }, reader.locale).join("\n"),
            ],
          ],
        },
      ]
    : [];

export const whereToCollect = (place: string, reader: Reader): readonly EmailPart[] =>
  place ? [{ facts: [[forVisitors.in(reader)("mail.at"), place]] }] : [];

/** The last order of a kind, for staff who may see orders. */
const lastOrder = <News, Services>(
  isMeant: (sql: SqlClient) => Statement<object>,
  newsIn: (order: OrderRow) => Effect.Effect<News, SqlError, Services>,
) =>
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const { staff } = yield* Call;
    if (!staff || !mayDo(staff, "orders.read")) return undefined;
    const [order] = yield* findOrders(sql`status <> 'draft' AND ${isMeant(sql)}
      ORDER BY placed_at DESC LIMIT 1`);
    return order && (yield* newsIn(order));
  }).pipe(Effect.orDie);

const thingsOf = ({ things }: OrderNews) => ({
  things: things.map(({ title, options, quantity }) => ({
    title: quantity > 1 ? `${title} × ${quantity}` : title,
    detail: Object.values(options).join(", "),
  })),
});

const labels = {
  number: forStaff.said("value.number"),
  name: forStaff.said("value.name"),
};

const asha: OrderNews = {
  number: "1282",
  name: "Asha Rao",
  things: [
    { title: "Moor jumper", options: { Size: "S", Colour: "Moss" }, quantity: 1 },
    { title: "Wool socks", options: { Size: "38 to 40" }, quantity: 2 },
  ],
};

const ashasParcel: ParcelNews = {
  ...asha,
  address: {
    line1: "12 MG Road",
    line2: "",
    city: "Bengaluru",
    region: "KA",
    postcode: "560001",
    country: "IN",
  },
  tracking: null,
  trackingUrl: "https://track.example/IN4839201",
};

export const orderSent = defineEmail({
  id: "shop.sent",
  title: forStaff.said("email.sent"),
  when: forStaff.said("email.sentWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.sent",
    heading: "mail.sentHeading",
    opening: "mail.sentText",
    button: "mail.track",
  },
  labels,
  write: (order: ParcelNews, reader) => {
    const { number, name, address, tracking, trackingUrl } = order;
    return {
      values: { number, name },
      url: trackingUrl ?? undefined,
      parts: [
        thingsOf(order),
        ...(tracking === null
          ? []
          : [{ facts: [[forVisitors.in(reader)("mail.tracking"), tracking] as const] }]),
        ...whereItGoes(address, name, reader),
      ],
    };
  },
  example: Effect.succeed(ashasParcel),
  real: lastOrder((sql) => sql`paid_at IS NOT NULL AND collects = 0`, sentNews),
});
export const orderReady = defineEmail({
  id: "shop.ready",
  title: forStaff.said("email.ready"),
  when: forStaff.said("email.readyWhen"),
  says: forVisitors,
  texts: { subject: "mail.ready", heading: "mail.readyHeading", opening: "mail.readyText" },
  labels,
  write: (order: PickUpNews, reader) => ({
    values: { number: order.number, name: order.name },
    parts: [thingsOf(order), ...whereToCollect(order.place, reader)],
  }),
  example: Effect.succeed({ ...asha, place: "7 Chhipa Mohalla\n10:00 - 18:00" }),
  real: lastOrder((sql) => sql`paid_at IS NOT NULL AND collects = 1`, readyNews),
});
/** Nobody paid the order by its last day. */
export const orderUnpaid = defineEmail({
  id: "shop.unpaid",
  title: forStaff.said("email.unpaid"),
  when: forStaff.said("email.unpaidWhen"),
  says: forVisitors,
  texts: { subject: "mail.unpaid", heading: "mail.unpaidHeading", opening: "mail.unpaidText" },
  labels,
  write: (order: OrderNews) => ({
    values: { number: order.number, name: order.name },
    parts: [thingsOf(order)],
  }),
  example: Effect.succeed(asha),
  real: lastOrder((sql) => sql`paid_at IS NULL`, orderNews),
});
