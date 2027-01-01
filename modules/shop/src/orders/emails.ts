import type { Place } from "@repo/addresses";
import { addressLines } from "@repo/addresses/world";
import { moneyText } from "@repo/definition/numbers";
import { exact } from "@repo/definition/numbers/server";
import type { Reader } from "@repo/definition/texts";
import { epochMillis } from "@repo/definition/time";
import { variantLabel } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { Call, Database, defineEmail, mayDo, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { ReturnRequests } from "../contract/returns.ts";
import { builtInOrderUrl, orderUrl } from "../order-page/url.ts";
import type { toldOf } from "../rules/returns.ts";
import { missingOf, type Shortage } from "../stock/allocation.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { dueAtDoor } from "./cash.ts";
import { hasLeft, linesIn, type ParcelRow, parcelsOfOrder } from "./parcels.ts";
import {
  costOf,
  findOrders,
  hereOf,
  itemsIn,
  type LineRow,
  linesOfOrder,
  namedItems,
  recipientOf,
  type OrderRow,
  stillTheirs,
} from "./rows.ts";
import { stockNotices } from "./stock-notice.ts";

/** What an email about an order says of it. */
interface OrderNews {
  readonly number: string;
  readonly name: string;
  /** The page of the order. */
  readonly url: string;
  readonly things: ReturnType<typeof namedItems>;
}

interface ParcelNews extends OrderNews {
  readonly parcel: number;
  readonly courier: string | null;
  /** What comes in another parcel. */
  readonly later: OrderNews["things"];
  readonly address: Place | null;
  readonly recipient: string | null;
  readonly tracking: string | null;
  readonly trackingUrl: string | null;
  /** What the courier asks for at the door. */
  readonly due: { readonly minorUnits: number; readonly currency: string } | null;
}
/** What to have ready at the door. */
const toPay = (
  { minorUnits, currency }: { readonly minorUnits: number; readonly currency: string },
  reader: Reader,
): EmailPart => ({
  facts: [[forVisitors.in(reader)("mail.toPay"), moneyText(minorUnits, currency, reader.locale)]],
});

interface PickUpNews extends OrderNews {
  /** Where the buyer comes for it, and when. */
  readonly place: string;
}

const newsOf = Effect.fnUntraced(function* (order: OrderRow, lines: readonly LineRow[]) {
  return {
    number: String(order.reference),
    name: order.name ?? "",
    url: (yield* orderUrl(order)).href,
    things: namedItems(stillTheirs(order, lines)),
  } satisfies OrderNews;
});

export const orderNews = Effect.fnUntraced(function* (order: OrderRow) {
  return yield* newsOf(order, yield* linesOfOrder(order.id));
});

export const sentNews = Effect.fnUntraced(function* (order: OrderRow, parcel: ParcelRow) {
  const lines = yield* linesOfOrder(order.id);
  return {
    ...(yield* newsOf(order, lines)),
    parcel: parcel.number,
    courier: parcel.courier,
    things: namedItems(linesIn(parcel, lines)),
    later: namedItems(
      itemsIn(lines)
        .map((line) => ({ ...line, quantity: hereOf(line) }))
        .filter(({ quantity }) => quantity > 0),
    ),
    address: parcel.address,
    recipient: parcel.recipient,
    tracking: parcel.tracking,
    trackingUrl: parcel.tracking_url,
    due: parcel.collect ? amountOf(parcel.collect, order) : null,
  };
});

export const placeOf = (order: OrderRow, delivery: string) =>
  [delivery, order.delivery_help].filter(Boolean).join("\n");

export const readyNews = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = yield* linesOfOrder(order.id);
  const { title } = costOf(lines).delivery;
  return { ...(yield* newsOf(order, lines)), place: placeOf(order, title) };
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

const itemOf = ({ title, options, quantity }: OrderNews["things"][number]) => ({
  title: quantity > 1 ? `${title} × ${quantity}` : title,
  detail: variantLabel(options),
});
const thingsOf = ({ things }: Pick<OrderNews, "things">) => ({ things: things.map(itemOf) });

const labels = {
  number: forStaff.said("value.number"),
  name: forStaff.said("value.name"),
};

const asha: OrderNews = {
  number: "1282",
  name: "Asha Rao",
  url: "https://site.example/pakshi/order/8f2c1d",
  things: [
    { title: "Moor jumper", options: { Size: "S", Colour: "Moss" }, quantity: 1 },
    { title: "Wool socks", options: { Size: "38 to 40" }, quantity: 2 },
  ],
};

const ashasParcel: ParcelNews = {
  ...asha,
  recipient: asha.name,
  parcel: 1,
  courier: null,
  address: {
    line1: "12 MG Road",
    line2: "",
    city: "Bengaluru",
    region: "KA",
    postcode: "560001",
    country: "IN",
  },
  later: [],
  tracking: null,
  trackingUrl: "https://track.example/IN4839201",
  due: null,
};

interface PlacedNews extends OrderNews {
  readonly address: Place | null;
  readonly recipient: string | null;
  readonly due: { readonly minorUnits: number; readonly currency: string };
}

const amountOf = (minorUnits: number, { currency }: OrderRow) => ({ minorUnits, currency });

export const placedNews = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = yield* linesOfOrder(order.id);
  const parcels = yield* parcelsOfOrder(order.id);
  return {
    ...(yield* newsOf(order, lines)),
    address: order.address,
    recipient: recipientOf(order),
    due: amountOf(dueAtDoor(order, lines, parcels) ?? 0, order),
  };
});

/** Somebody ordered and pays at the door. With money online, the receipt says all of this. */
export const orderPlaced = defineEmail({
  id: "shop.placed",
  title: forStaff.said("email.placed"),
  when: forStaff.said("email.placedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.placed",
    heading: "mail.placedHeading",
    opening: "mail.placedText",
    button: "page.see",
  },
  labels,
  write: ({ number, name, url, address, due, ...order }: PlacedNews, reader) => ({
    values: { number, name },
    url,
    parts: [
      thingsOf(order),
      toPay(due, reader),
      ...whereItGoes(address, order.recipient ?? name, reader),
    ],
  }),
  example: Effect.succeed({
    ...asha,
    address: ashasParcel.address,
    recipient: asha.name,
    due: { minorUnits: 187_600, currency: "INR" },
  }),
  real: lastOrder((sql) => sql`pay_by = 'cash'`, placedNews),
});

export const orderSent = defineEmail({
  id: "shop.sent",
  title: forStaff.said("email.sent"),
  when: forStaff.said("email.sentWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.sent",
    heading: "mail.sentHeading",
    opening: "mail.sentText",
    button: "page.see",
  },
  labels,
  write: (order: ParcelNews, reader) => {
    const { number, name, url, address, later, tracking, trackingUrl, due } = order;
    const say = forVisitors.in(reader);
    return {
      values: { number, name },
      url,
      parts: [
        {
          text: [say("page.parcel", { number: String(order.parcel) }), order.courier]
            .filter(Boolean)
            .join(" · "),
        },
        ...(trackingUrl === null ? [] : [{ link: { label: say("mail.track"), url: trackingUrl } }]),
        thingsOf(order),
        ...(tracking === null ? [] : [{ facts: [[say("mail.tracking"), tracking] as const] }]),
        ...(due ? [toPay(due, reader)] : []),
        ...(later.length ? [{ text: say("mail.later") }, thingsOf({ things: later })] : []),
        ...whereItGoes(address, order.recipient ?? name, reader),
      ],
    };
  },
  example: Effect.succeed(ashasParcel),
  real: lastOrder(
    (sql) => sql`released_at IS NOT NULL AND collects = 0`,
    // The last parcel, or else what it would say of all that waits.
    Effect.fnUntraced(function* (order) {
      const last = (yield* parcelsOfOrder(order.id)).findLast(hasLeft);
      if (last) return yield* sentNews(order, last);
      const news = yield* orderNews(order);
      return {
        ...news,
        parcel: 1,
        courier: null,
        address: order.address,
        recipient: recipientOf(order),
        later: [],
        tracking: null,
        trackingUrl: null,
        due: null,
      };
    }),
  ),
});
export const orderReady = defineEmail({
  id: "shop.ready",
  title: forStaff.said("email.ready"),
  when: forStaff.said("email.readyWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.ready",
    heading: "mail.readyHeading",
    opening: "mail.readyText",
    button: "page.see",
  },
  labels,
  write: (order: PickUpNews, reader) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: [
      thingsOf(order),
      ...whereToCollect(order.place, reader),
      { facts: [[forVisitors.in(reader)("delivery.reference"), order.number]] },
    ],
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
  texts: {
    subject: "mail.unpaid",
    heading: "mail.unpaidHeading",
    opening: "mail.unpaidText",
    button: "page.see",
  },
  labels,
  write: (order: OrderNews) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: [thingsOf(order)],
  }),
  example: Effect.succeed(asha),
  real: lastOrder((sql) => sql`paid_at IS NULL`, orderNews),
});

export const revisedNews = Effect.fnUntraced(function* (order: OrderRow) {
  const lines = yield* linesOfOrder(order.id);
  return {
    ...(yield* newsOf(order, lines)),
    total: amountOf(costOf(lines).total, order),
  };
});

export const orderRevised = defineEmail({
  id: "shop.revised",
  title: forStaff.said("email.revised"),
  when: forStaff.said("email.revisedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.revised",
    heading: "mail.revisedHeading",
    opening: "mail.revisedText",
    button: "page.see",
  },
  labels,
  write: (order: Effect.Success<ReturnType<typeof revisedNews>>, reader) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: [
      thingsOf(order),
      {
        facts: [
          [
            forVisitors.in(reader)("total"),
            moneyText(order.total.minorUnits, order.total.currency, reader.locale),
          ],
        ],
      },
    ],
  }),
  example: Effect.succeed({ ...asha, total: { minorUnits: 187_600, currency: "INR" } }),
  real: lastOrder((sql) => sql`status = 'placed'`, revisedNews),
});

export const proposalNews = Effect.fnUntraced(function* (order: OrderRow) {
  return {
    number: String(order.reference),
    name: order.name ?? "",
    url: builtInOrderUrl(order.link, (yield* Site).address).href,
  };
});

export const orderProposal = defineEmail({
  id: "shop.proposal",
  title: forStaff.said("email.proposal"),
  when: forStaff.said("email.proposalWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.proposal",
    heading: "edit.review",
    opening: "mail.proposalText",
    button: "edit.review",
  },
  labels,
  write: (order: Pick<OrderNews, "number" | "name" | "url">) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: [],
  }),
  example: Effect.succeed(asha),
  real: lastOrder((sql) => sql`status='placed'`, proposalNews),
});

/** Somebody else can have the link in the emails so far. */
export const orderLink = defineEmail({
  id: "shop.link",
  title: forStaff.said("email.link"),
  when: forStaff.said("email.linkWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.link",
    heading: "mail.linkHeading",
    opening: "mail.linkText",
    button: "page.see",
  },
  labels,
  write: (order: OrderNews) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: [thingsOf(order)],
  }),
  example: Effect.succeed(asha),
  real: lastOrder((sql) => sql`paid_at IS NOT NULL`, orderNews),
});

export const orderReturn = defineEmail({
  id: "shop.return",
  title: forStaff.said("email.return"),
  when: forStaff.said("email.returnWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.return",
    heading: "return.title",
    opening: "mail.returnText",
    button: "page.see",
  },
  labels,
  write: (
    order: Omit<OrderNews, "things"> & {
      things: ReturnRequests["requests"][number]["things"];
      state: ReturnType<typeof toldOf>["state"];
      deducts: boolean;
      message: string;
      deduction: number;
      currency: string;
      shipping: string;
    },
    reader,
  ) => {
    const say = forVisitors.in(reader);
    return {
      values: { number: order.number, name: order.name },
      url: order.url,
      parts: [
        {
          things: order.things.map((thing) => ({
            ...itemOf(thing),
            detail: [
              variantLabel(thing.options),
              thing.received > 0 &&
                say("return.progress", {
                  received: String(thing.received),
                  damaged: String(thing.damaged),
                  outstanding: String(thing.outstanding),
                }),
            ]
              .filter(Boolean)
              .join(" · "),
          })),
        },
        { text: say(`return.${order.state}`) },
        { text: order.message },
        ...(order.deducts
          ? [
              { text: order.shipping },
              {
                text: !order.deduction
                  ? say("return.noDeduction")
                  : say("return.deduction", {
                      amount: moneyText(order.deduction, order.currency, reader.locale),
                    }),
              },
            ]
          : []),
      ],
    };
  },
  example: Effect.succeed({
    ...asha,
    things: asha.things.map((thing, index) => ({
      ...thing,
      line: String(index),
      received: 0,
      damaged: 0,
      outstanding: thing.quantity,
    })),
    state: "approved" as const,
    deducts: true,
    message: "Bring the items to the shop.",
    deduction: 0,
    currency: "INR",
    shipping: "In person",
  }),
});

interface StockNews extends Pick<OrderNews, "number" | "name" | "url"> {
  readonly lines: readonly (Pick<LineRow, "title" | "options"> & Shortage)[];
}

export const expectedNews = Effect.fnUntraced(function* (order: OrderRow, variant: string) {
  const missing = yield* missingOf([order.id]);
  const lines = (yield* linesOfOrder(order.id)).flatMap((line) => {
    const stock = missing(line);
    return line.variant === variant && (stock.waiting || stock.missing)
      ? [{ title: line.title, options: line.options, ...stock }]
      : [];
  });
  if (!lines.some((line) => line.waiting > 0)) return;
  return {
    number: String(order.reference),
    name: order.name ?? "",
    url: (yield* orderUrl(order)).href,
    lines,
  };
});

export const orderExpected = defineEmail({
  id: "shop.expected",
  title: forStaff.said("stock.moved"),
  when: forStaff.said("stock.movedWhen"),
  says: forVisitors,
  texts: {
    subject: "mail.expected",
    heading: "mail.expectedHeading",
    opening: "mail.expectedText",
    button: "page.see",
  },
  labels,
  write: (order: StockNews, reader) => ({
    values: { number: order.number, name: order.name },
    url: order.url,
    parts: order.lines.flatMap((line) =>
      stockNotices(line, forVisitors.in(reader)).map((text) => ({ text })),
    ),
  }),
  example: Effect.succeed({
    ...asha,
    lines: asha.things.slice(0, 1).map((thing) => ({
      ...thing,
      waiting: 1,
      late: 0,
      missing: 0,
      comesOn: "2027-03-01",
    })),
  }),
});

interface DraftNews extends Pick<OrderNews, "name" | "url"> {
  readonly until: number;
  readonly timeZone: string;
  readonly things: readonly Pick<
    LineRow,
    "title" | "options" | "quantity" | "quoted_waiting" | "quoted_comes_on"
  >[];
  readonly total: number;
  readonly amount: number;
  readonly currency: string;
}

export const draftLink = defineEmail({
  id: "shop.draft",
  title: forStaff.said("draft.email"),
  when: forStaff.said("draft.when"),
  says: forVisitors,
  texts: { subject: "mail.draft", heading: "mail.draft", opening: "mail.draftText", button: "pay" },
  labels: { name: labels.name, amount: forStaff.said("draft.due") },
  write: ({ name, things, url, total, amount, currency, until, timeZone }: DraftNews, reader) => {
    const say = forVisitors.in(reader);
    const format = (value: number) => moneyText(value, currency, reader.locale);
    const facts: [string, string][] = [[say("total"), format(total)]];
    const notices = things.flatMap(
      ({ title, options, quoted_waiting: waiting, quoted_comes_on: comesOn }) =>
        stockNotices({ title, options, waiting, comesOn, late: 0, missing: 0 }, say),
    );
    if (total > amount)
      facts.push([say("mail.draftBalance"), format(exact(total).minus(amount).units)]);
    const deadline = new Intl.DateTimeFormat(reader.locale, {
      dateStyle: "long",
      timeStyle: "long",
      timeZone,
    }).format(until);
    facts.push([say("mail.draftDeadline"), deadline]);
    return {
      values: { name, amount: { minorUnits: amount, currency } },
      url,
      parts: [thingsOf({ things }), ...notices.map((text) => ({ text })), { facts }],
    };
  },
  example: Effect.succeed({
    name: asha.name,
    things: asha.things.map((thing) => ({ ...thing, quoted_waiting: 0, quoted_comes_on: null })),
    url: "https://site.example/pay",
    until: epochMillis("2027-03-10T09:40:00Z"),
    timeZone: "Europe/London",
    total: 12000,
    amount: 3000,
    currency: "GBP",
  }),
});
