import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress, newSecret } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { ask, Database, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import { approveOrderRefund, Books, prepareRefund } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { listDeliveries, listZones } from "../delivery/rows.ts";
import { refuseWhileOut } from "../orders/cash.ts";
import { describe } from "../orders/paying.ts";
import { type OrderRow, writeAddress } from "../orders/rows.ts";
import { cancelOrder as endOrder, personOf } from "../orders/steps.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { reaches } from "../rules/zones.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { onlyIf, releasedOrder, placedOrder, saveOnce } from "./refuse.ts";

/** The address as the post writes it, or a sentence for each part that can't be right. */
export const placeOf = Effect.fnUntraced(function* (typed: Place | null, phone: string | null) {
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

const checkRoute = Effect.fnUntraced(function* (order: OrderRow, place: Place) {
  const before = order.address;
  if (!before || partsOfPlace.every((part) => place[part] === before[part])) return;
  const changed = staffRefusal("condition", forStaff.said("order.route"), { fields: ["address"] });
  if (order.postage || before.region !== place.region) return yield* changed;
  if (before.postcode === place.postcode) return;
  const methods = yield* listDeliveries({ id: order.market, currency: order.currency });
  const method = methods.find((way) => way.id === order.delivery_id);
  if (!method || method.collects || method.carrier) return yield* changed;
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone]));
  if (reaches({ goesTo: method.goes_to, notTo: method.not_to }, zones, place) !== "yes")
    return yield* changed;
});

export const changeBuyer = Effect.fn("orders.changeBuyer")(function* ({
  id,
  name: typed,
  email,
  phone,
  address,
}: InputOf<typeof orders, "change_buyer">) {
  const { sql, payments } = yield* Books;
  const order = yield* releasedOrder(id);
  const name = typed.trim();
  if (!isEmailAddress(email))
    return yield* staffRefusal("invalid", forStaff.said("order.email"), { fields: ["email"] });
  if (address && address.country !== order.address?.country)
    return yield* staffRefusal("invalid", forStaff.said("order.country"));
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("order.name"), { fields: ["name"] });
  const place = order.collects ? null : yield* placeOf(address, phone);
  if (place) yield* checkRoute(order, place);
  const isReaddressed = email.toLowerCase() !== order.email?.toLowerCase();
  const person = isReaddressed
    ? yield* personOf({ ...order, email, name, phone: phone?.trim() || null })
    : order.person_id;
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_send", "part_sent", "to_collect", "ready")),
    sql`UPDATE shop_orders SET ${sql.update({
      name,
      email,
      phone: phone?.trim() || null,
      address: place && writeAddress(place),
      // Somebody else can have the emails that went to the old address.
      ...(isReaddressed && { link: newSecret(20) }),
      person_id: person,
    })} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { ...order, name, email, phone }),
    // Emails about the money go there too.
    payments.updateAll(sql`goods = ${id}`, { buyerName: name, buyerEmail: email }),
    ...(isReaddressed ? [yield* emailBuyer(id, newLink)] : []),
  ]);
});

const newLink = { about: "link", parcel: null } as const;
/** Whoever has the old link sees nothing any more, and the buyer gets an email with the new one. */
export const replaceLink = Effect.fn("orders.newLink")(function* ({
  id,
}: InputOf<typeof orders, "new_link">) {
  const { sql } = yield* Books;
  yield* placedOrder(id);
  yield* saveOnce([
    sql`UPDATE shop_orders SET link = ${newSecret(20)} WHERE id = ${id}`,
    yield* emailBuyer(id, newLink),
  ]);
});

const cancellation = Effect.fnUntraced(function* (id: string) {
  const payments = yield* ask(orderMoney, "of", { order: id });
  return yield* Effect.forEach(
    payments.filter((p) => p.state !== "closed" && !p.isMistaken && !p.isCancelled),
    Effect.fnUntraced(function* (payment) {
      const refund =
        payment.state === "paid" ? yield* prepareRefund({ payment: payment.id, left: null }) : null;
      return { payment: payment.id, refund };
    }),
  );
});

export const prepareCancel = Effect.fn("orders.prepareCancel")(function* ({
  id,
}: InputOf<typeof orders, "prepare_cancel">) {
  const order = yield* placedOrder(id);
  const refunds = (yield* cancellation(id)).flatMap(({ refund }) => refund ?? []);
  return {
    left: wireMoney(
      refunds.reduce((amount, one) => amount + one.left.$money[0], 0),
      order.currency,
    ),
    byHandAt: refunds.find((one) => one.byHandAt !== null)?.byHandAt ?? null,
    wasByHand: refunds.some((one) => one.wasByHand),
  };
});

/** Check providers before reserving every refund and closing the open links in one transaction. */
export const cancelOrder = Effect.fn("orders.cancel")(function* ({
  id,
}: InputOf<typeof orders, "cancel">) {
  const order = yield* placedOrder(id);
  if (order.status === "cancelled") return;
  const targets = yield* cancellation(id);
  yield* transaction(
    Effect.gen(function* () {
      const found = yield* describe(id);
      if (!found || found.order.status !== "placed") return;
      if (found.order.revision !== order.revision)
        return yield* staffRefusal("condition", forStaff.said("order.changed"));
      if (order.pay_by === "cash") yield* refuseWhileOut(found.parcels);
      const { sql } = yield* Database;
      const approval = yield* approveOrderRefund();
      yield* sql`UPDATE shop_orders SET cancellation_approval = ${approval.id} WHERE id = ${id}`;
      for (const { payment, refund } of targets) {
        yield* approval.reserve({
          target: { payment },
          amount: null,
          keep: false,
          once: null,
          ...(refund && { seen: refund.seen }),
        });
      }
      // No outstanding payment, as on an uncollected cash order.
      if ((yield* placedOrder(id)).status === "placed") yield* endOrder(found, true);
    }),
  );
});
