import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress } from "@repo/definition/values";
import { Call, Database, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import { Books, startRefund } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { StaffInput } from "../contract/staff.ts";
import { followMoney } from "../orders/paying.ts";
import { writeAddress } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { countToSend } from "../orders/to-send.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./orders.ts";
import { shownOrder, refuseWith, saveOnce } from "./refuse.ts";

/** Stops a batch if a colleague was faster, so that this step doesn't fit the order any more. */
const onlyIf = Effect.fnUntraced(function* (id: string, fits: Statement<object>) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  return refuse(
    forStaff.said("order.changed"),
    sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND (${fits}))`,
  );
});

const readTracking = Effect.fnUntraced(function* (trackingUrl: string | null) {
  const tracking = trackingUrl?.trim() || null;
  if (tracking === null || /^https?:$/u.test(URL.parse(tracking)?.protocol ?? "")) return tracking;
  return yield* staffRefusal("invalid", forStaff.said("order.tracking"));
});

/** Statements that change the parcel of an order. Its first one has the ID of the order. */
const moveParcel = Effect.fnUntraced(function* (
  order: string,
  changes: {
    readonly state: "packed" | "sent" | "delivered";
    readonly packed_at?: number;
    readonly sent_at?: number;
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

export const markSent = Effect.fn("shop.markSent")(function* ({
  id,
  trackingUrl,
}: StaffInput<"shop.mark_sent">) {
  const { sql } = yield* Database;
  const tracking = yield* readTracking(trackingUrl);
  yield* saveOnce([
    yield* onlyIf(id, sql`${hasStatus(sql, "paid")} AND collects = 0`),
    ...(yield* moveParcel(id, {
      state: "sent",
      sent_at: yield* Clock.currentTimeMillis,
      tracking_url: tracking,
    })),
    ...(yield* emailBuyer(id, "sent")),
  ]);
  return null;
});

export const correctSent = Effect.fn("shop.correctSent")(function* ({
  id,
  trackingUrl,
  tellBuyer,
}: StaffInput<"shop.correct_sent">) {
  const { sql } = yield* Database;
  const tracking = yield* readTracking(trackingUrl);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "sent")),
    sql`UPDATE shop_parcels SET tracking_url = ${tracking} WHERE order_id = ${id}`,
    ...(tellBuyer ? yield* emailBuyer(id, "sent") : []),
  ]);
  return null;
});

/**
 * The tracking link stays, for whoever only wants to correct something and send it again. If staff have
 * found out meanwhile that nobody paid, the order waits for its money, because it is here again.
 */
export const stepBack = Effect.fn("shop.stepBack")(function* ({
  id,
  from,
}: StaffInput<"shop.step_back">) {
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
  return null;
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

export const changeBuyer = Effect.fn("shop.changeBuyer")(function* ({
  id,
  name: typed,
  email,
  phone,
  address,
}: StaffInput<"shop.change_buyer">) {
  const { sql, payments } = yield* Books;
  const order = yield* shownOrder(id);
  const name = typed.trim();
  if (!isEmailAddress(email))
    return yield* staffRefusal("invalid", forStaff.said("order.email"), { fields: ["email"] });
  if (address && address.country !== order.address?.country)
    return yield* staffRefusal("invalid", forStaff.said("order.country"));
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("order.name"), { fields: ["name"] });
  const place = order.collects ? null : yield* placeOf(address, phone);
  yield* saveOnce([
    yield* onlyIf(id, sql`${hasStatus(sql, "paid")} OR ${hasStatus(sql, "ready")}`),
    sql`UPDATE shop_orders SET ${sql.update({
      name,
      email,
      phone: phone?.trim() || null,
      address: place && writeAddress(place),
    })} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { ...order, name, email }),
    // Emails about the money go there too.
    payments.update(order.payment_id ?? "", { buyerName: name, buyerEmail: email }),
  ]);
  return null;
});

export const markReady = Effect.fn("shop.markReady")(function* ({
  id,
}: StaffInput<"shop.mark_ready">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* onlyIf(id, sql`${hasStatus(sql, "paid")} AND collects = 1`),
    ...(yield* moveParcel(id, { state: "packed", packed_at: yield* Clock.currentTimeMillis })),
    ...(yield* emailBuyer(id, "ready")),
  ]);
  return null;
});

export const markCollected = Effect.fn("shop.markCollected")(function* ({
  id,
}: StaffInput<"shop.mark_collected">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* onlyIf(
      id,
      sql`collects = 1 AND (${hasStatus(sql, "paid")} OR ${hasStatus(sql, "ready")})`,
    ),
    ...(yield* moveParcel(id, { state: "delivered", sent_at: yield* Clock.currentTimeMillis })),
  ]);
  return null;
});

/** The payment engine gives the money back, and tells the order that it is cancelled. */
export const cancelOrder = Effect.fn("shop.cancelOrder")(function* ({
  id,
}: StaffInput<"shop.cancel_order">) {
  const order = yield* shownOrder(id);
  if (order.status === "cancelled" || order.payment_id === null) return null;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: null,
    keep: false,
    once: null,
    cause: { _tag: "staff", name: staff?.name ?? "" },
  });
  return null;
});
