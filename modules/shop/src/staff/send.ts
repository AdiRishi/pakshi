import { isAddress } from "@repo/email";
import { Books, startRefund } from "@repo/payments/runtime";
import { Call, Database, Jobs, staffRefusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { missingIn } from "../checkout/answers.ts";
import type { StaffInput } from "../contract/staff.ts";
import { writeAddress } from "../orders/rows.ts";
import { tellBuyerJob, type About } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { countToSend } from "../orders/to-send.ts";
import { placedOrder } from "./orders.ts";
import { refuseWith, saveOnce } from "./refuse.ts";

/** Only an order that waits can be sent or collected, and only one of the two fits it. */
const stillWaits = Effect.fnUntraced(function* (id: string, collects: boolean) {
  const refuse = yield* refuseWith;
  return refuse(
    {
      en: "This order doesn't wait any more. Somebody has sent or cancelled it.",
      fr: "Cette commande n'attend plus. Quelqu'un l'a envoyée ou annulée.",
    },
    `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders
      WHERE id = ? AND state = 'paid' AND collects = ?)`,
    [id, Number(collects)],
  );
});

const readTracking = Effect.fnUntraced(function* (trackingUrl: string | null) {
  const tracking = trackingUrl?.trim() || null;
  if (tracking === null || /^https?:$/u.test(URL.parse(tracking)?.protocol ?? "")) return tracking;
  return yield* staffRefusal("invalid", {
    en: "Paste the whole address, such as https://www.royalmail.com/track/AB123.",
    fr: "Collez l'adresse entière, comme https://www.laposte.fr/suivi/AB123.",
  });
});

const emailBuyer = Effect.fnUntraced(function* (order: string, about: About) {
  return yield* (yield* Jobs).save(tellBuyerJob, { order, about, mail: crypto.randomUUID() });
});

export const markSent = Effect.fn("shop.markSent")(function* ({
  id,
  trackingUrl,
}: StaffInput<"shop.mark_sent">) {
  const { sql } = yield* Database;
  const tracking = yield* readTracking(trackingUrl);
  yield* saveOnce([
    yield* stillWaits(id, false),
    sql`UPDATE shop_orders SET state = 'sent', sent_at = ${yield* Clock.currentTimeMillis},
      tracking_url = ${tracking} WHERE id = ${id}`,
    countToSend(sql, id),
    yield* emailBuyer(id, "sent"),
  ]);
  return null;
});

const stillHas = Effect.fnUntraced(function* (
  id: string,
  state: "state = 'sent'" | "(state IN ('sent', 'collected') OR ready_at IS NOT NULL)",
) {
  const refuse = yield* refuseWith;
  return refuse(
    {
      en: "Somebody has changed this order in the meantime. Look at it again.",
      fr: "Quelqu'un a modifié cette commande entre-temps. Vérifiez-la à nouveau.",
    },
    `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders
      WHERE id = ? AND state <> 'cancelled' AND ${state})`,
    [id],
  );
});

export const correctSent = Effect.fn("shop.correctSent")(function* ({
  id,
  trackingUrl,
  tellBuyer,
}: StaffInput<"shop.correct_sent">) {
  const { sql } = yield* Database;
  const tracking = yield* readTracking(trackingUrl);
  yield* saveOnce([
    yield* stillHas(id, "state = 'sent'"),
    sql`UPDATE shop_orders SET tracking_url = ${tracking} WHERE id = ${id}`,
    ...(tellBuyer ? [yield* emailBuyer(id, "sent")] : []),
  ]);
  return null;
});

export const markNotSent = Effect.fn("shop.markNotSent")(function* ({
  id,
}: StaffInput<"shop.mark_not_sent">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* stillHas(id, "(state IN ('sent', 'collected') OR ready_at IS NOT NULL)"),
    sql`UPDATE shop_orders SET ready_at = CASE state WHEN 'paid' THEN NULL ELSE ready_at END,
      state = 'paid', sent_at = NULL, tracking_url = NULL WHERE id = ${id}`,
    countToSend(sql, id),
  ]);
  return null;
});

export const changeBuyer = Effect.fn("shop.changeBuyer")(function* ({
  id,
  name: typed,
  email,
  phone,
  address,
}: StaffInput<"shop.change_buyer">) {
  const { sql, payments } = yield* Books;
  const order = yield* placedOrder(id);
  const name = typed.trim();
  if (!isAddress(email))
    return yield* staffRefusal("invalid", {
      en: "Write an email address, such as asha@example.com.",
      fr: "Indiquez une adresse e-mail, comme asha@example.com.",
    });
  if (address && address.country !== order.address?.country)
    return yield* staffRefusal("invalid", {
      en: "The buyer paid for the delivery to one country. For another one, cancel the order and ask them to order again.",
      fr: "L'acheteur a payé la livraison dans un pays. Pour un autre, annulez la commande et demandez-lui de la passer à nouveau.",
    });
  const isAddressed = order.collects || address !== null;
  const { line1, city, postcode } = address ?? { line1: "", city: "", postcode: "" };
  if (!isAddressed || missingIn({ name, line1, city, postcode }, address?.country ?? null).length)
    return yield* staffRefusal("invalid", {
      en: "Fill in the name, the street, the town and the postcode.",
      fr: "Remplissez le nom, la rue, la ville et le code postal.",
    });
  yield* saveOnce([
    yield* stillWaits(id, order.collects),
    sql`UPDATE shop_orders SET ${sql.update({
      name,
      email,
      phone: phone?.trim() || null,
      address: address && writeAddress(address),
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
    yield* stillWaits(id, true),
    sql`UPDATE shop_orders SET ready_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`,
    yield* emailBuyer(id, "ready"),
  ]);
  return null;
});

export const markCollected = Effect.fn("shop.markCollected")(function* ({
  id,
}: StaffInput<"shop.mark_collected">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* stillWaits(id, true),
    sql`UPDATE shop_orders SET state = 'collected', sent_at = ${yield* Clock.currentTimeMillis}
      WHERE id = ${id}`,
    countToSend(sql, id),
  ]);
  return null;
});

/** The payment engine gives the money back, and tells the order that it is cancelled. */
export const cancelOrder = Effect.fn("shop.cancelOrder")(function* ({
  id,
}: StaffInput<"shop.cancel_order">) {
  const order = yield* placedOrder(id);
  if (order.state === "cancelled" || order.payment_id === null) return null;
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
