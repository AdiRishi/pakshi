import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import { Books, startRefund } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { orders } from "../contract/orders.ts";
import { followMoney } from "../orders/paying.ts";
import { writeAddress } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { countToSend } from "../orders/to-send.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { paidOrder, placedOrder, refuseWith, saveOnce } from "./refuse.ts";

/** Stops a batch if a colleague was faster, so that this step doesn't fit the order any more. */
const onlyIf = Effect.fnUntraced(function* (id: string, fits: Statement<object>) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  return refuse(
    forStaff.said("order.changed"),
    sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND (${fits}))`,
  );
});

/** An order that somebody paid and that reaches its buyer in this way. */
const orderThat = Effect.fnUntraced(function* (way: "is sent" | "is collected", id: string) {
  const { collects } = yield* paidOrder(id);
  if (collects === (way === "is collected")) return;
  const why = forStaff.said(collects ? "order.isCollected" : "order.isSent");
  return yield* staffRefusal("condition", why);
});

/** What staff typed, scanned or pasted: a number of the courier, or a link. */
const readTracking = Effect.fnUntraced(function* (typed: string | null) {
  const text = typed?.trim() || null;
  if (text === null) return { tracking: null, tracking_url: null };
  // Two cells of a table have a tab between them.
  const isOne = !/\p{Cc}/u.test(text);
  if (isOne && /^https?:$/u.test(URL.parse(text)?.protocol ?? ""))
    return { tracking: null, tracking_url: text };
  // No courier has these in a number, so it is a part of a link.
  if (isOne && text.length <= 60 && !/[/.:]/u.test(text))
    return { tracking: text, tracking_url: null };
  return yield* staffRefusal("invalid", forStaff.said("order.tracking"), { fields: ["tracking"] });
});

/** Statements that change the parcel of an order. Its first one has the ID of the order. */
const moveParcel = Effect.fnUntraced(function* (
  order: string,
  changes: {
    readonly state: "packed" | "sent" | "delivered";
    readonly packed_at?: number;
    readonly sent_at?: number;
    readonly tracking?: string | null;
    readonly tracking_url?: string | null;
  },
) {
  const { sql } = yield* Database;
  return [
    sql<object>`INSERT INTO shop_parcels ${sql.insert({ id: order, order_id: order, ...changes })}
      ON CONFLICT (id) DO UPDATE SET ${sql.update(changes)}`,
    ...countToSend(sql, order),
  ];
});

export const markSent = Effect.fn("orders.send")(function* ({
  id,
  tracking,
  canTakeBack,
}: InputOf<typeof orders, "send">) {
  const { sql } = yield* Database;
  const parcel = yield* readTracking(tracking);
  yield* orderThat("is sent", id);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_send")),
    ...(yield* moveParcel(id, {
      state: "sent",
      sent_at: yield* Clock.currentTimeMillis,
      ...parcel,
    })),
    yield* emailBuyer(id, "sent", canTakeBack),
  ]);
});

export const correctSent = Effect.fn("orders.correctTracking")(function* ({
  id,
  tracking,
  tellBuyer,
}: InputOf<typeof orders, "correct_tracking">) {
  const { sql } = yield* Database;
  const parcel = yield* readTracking(tracking);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "sent")),
    sql`UPDATE shop_parcels SET ${sql.update(parcel)} WHERE order_id = ${id}`,
    ...(tellBuyer ? [yield* emailBuyer(id, "sent")] : []),
  ]);
});

/**
 * The tracking stays, for whoever only wants to correct something and send it again. If staff have
 * found out meanwhile that nobody paid, the order waits for its money, because it is here again.
 */
export const stepBack = Effect.fn("orders.stepBack")(function* ({
  id,
  from,
}: InputOf<typeof orders, "step_back">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, from)),
    sql`UPDATE shop_parcels SET state = 'packed', sent_at = NULL WHERE order_id = ${id}`,
    // Nobody has said that a buyer can come for it.
    sql`DELETE FROM shop_parcels WHERE order_id = ${id} AND ${
      from === "ready"
        ? sql`1`
        : sql`packed_at IS NULL
      AND EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND collects = 1)`
    }`,
    ...countToSend(sql, id),
  ]);
  yield* followMoney({ order: id });
}, transaction);

/** The address as the post writes it, or a sentence for each part that can't be right. */
const placeOf = Effect.fnUntraced(function* (typed: Place | null, phone: string | null) {
  const form = typed && placeForm(typed.country, yield* staffReader);
  if (!form) return yield* staffRefusal("invalid", forStaff.said("order.address"));
  const { place, mistakes } = readPlace(form, typed);
  const problems = partsOfPlace.flatMap((part) => {
    const message = mistakes[part];
    if (message === undefined) return [];
    return [{ field: "address", path: `address.${part}`, label: form.labels[part], message }];
  });
  if (!problems.length) {
    if (form.needsPhone && !phone?.trim())
      return yield* staffRefusal("invalid", forStaff.said("order.phone"), { fields: ["phone"] });
    return place;
  }
  const says = { lines: problems.map(({ label, message }) => `${label}: ${message}`) };
  return yield* staffRefusal("invalid", says, { problems });
});

export const changeBuyer = Effect.fn("orders.changeBuyer")(function* ({
  id,
  name: typed,
  email,
  phone,
  address,
}: InputOf<typeof orders, "change_buyer">) {
  const { sql, payments } = yield* Books;
  const order = yield* paidOrder(id);
  const name = typed.trim();
  if (!isEmailAddress(email))
    return yield* staffRefusal("invalid", forStaff.said("order.email"), { fields: ["email"] });
  if (address && address.country !== order.address?.country)
    return yield* staffRefusal("invalid", forStaff.said("order.country"));
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("order.name"), { fields: ["name"] });
  const place = order.collects ? null : yield* placeOf(address, phone);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_send", "to_collect", "ready")),
    sql`UPDATE shop_orders SET ${sql.update({
      name,
      email,
      phone: phone?.trim() || null,
      address: place && writeAddress(place),
    })} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { ...order, name, email, phone }),
    // Emails about the money go there too.
    payments.update(order.payment_id ?? "", { buyerName: name, buyerEmail: email }),
  ]);
});

export const markReady = Effect.fn("orders.ready")(function* ({
  id,
  canTakeBack,
}: InputOf<typeof orders, "ready">) {
  const { sql } = yield* Database;
  yield* orderThat("is collected", id);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_collect")),
    ...(yield* moveParcel(id, { state: "packed", packed_at: yield* Clock.currentTimeMillis })),
    yield* emailBuyer(id, "ready", canTakeBack),
  ]);
});

export const markCollected = Effect.fn("orders.collected")(function* ({
  id,
}: InputOf<typeof orders, "collected">) {
  const { sql } = yield* Database;
  yield* orderThat("is collected", id);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_collect", "ready")),
    ...(yield* moveParcel(id, { state: "delivered", sent_at: yield* Clock.currentTimeMillis })),
  ]);
});

/** The payment engine gives the money back, and tells the order that it is cancelled. */
export const cancelOrder = Effect.fn("orders.cancel")(function* ({
  id,
}: InputOf<typeof orders, "cancel">) {
  const order = yield* placedOrder(id);
  if (order.status === "cancelled" || order.payment_id === null) return;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: null,
    keep: false,
    once: null,
    cause: staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
  });
});
