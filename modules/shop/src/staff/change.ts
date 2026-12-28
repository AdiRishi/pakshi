import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress, newSecret } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { ask, Call, staffReader, staffRefusal, transaction } from "@repo/module/runtime";
import { Books, prepareRefund, startRefund } from "@repo/payments";
import { orderMoney } from "@repo/payments/contract";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { listDeliveries, listZones } from "../delivery/rows.ts";
import { refuseWhileOut } from "../orders/cash.ts";
import { parcelsOf } from "../orders/parcels.ts";
import { describe, isThere } from "../orders/paying.ts";
import { type OrderRow, writeAddress } from "../orders/rows.ts";
import { cancelOrder as endOrder, personOf } from "../orders/steps.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { reaches } from "../rules/zones.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { onlyIf, releasedOrder, placedOrder, saveOnce } from "./refuse.ts";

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
    payments.update(order.payment_id ?? "", { buyerName: name, buyerEmail: email }),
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

const cashToRefund = Effect.fnUntraced(function* (id: string) {
  return (yield* ask(orderMoney, "of", { order: id })).filter(isThere);
});

export const prepareCancel = Effect.fn("orders.prepareCancel")(function* ({
  id,
}: InputOf<typeof orders, "prepare_cancel">) {
  const order = yield* placedOrder(id);
  if (order.pay_by === "online" && order.payment_id !== null && order.paid_at !== null) {
    const { left, byHandAt, wasByHand } = yield* prepareRefund({
      payment: order.payment_id,
      left: null,
    });
    return { left, byHandAt, wasByHand };
  }
  const cash = order.pay_by === "cash" ? yield* cashToRefund(id) : [];
  const left = cash.reduce((sum, one) => sum + one.amount - one.refunded, 0);
  return { left: wireMoney(left, order.currency), byHandAt: null, wasByHand: cash.length > 0 };
});

/** What the couriers have brought goes back by hand. Without any, the order just ends. */
const cancelCashOrder = Effect.fnUntraced(function* ({ id }: OrderRow) {
  const { staff } = yield* Call;
  yield* refuseWhileOut((yield* parcelsOf([id])).get(id) ?? []);
  const there = yield* cashToRefund(id);
  for (const [index, { id: payment }] of there.entries())
    yield* startRefund({
      target: { payment },
      amount: null,
      // The last one ends the order, and by then nothing of the others is left.
      keep: index < there.length - 1,
      once: null,
      cause: staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
    });
  if (there.length) return;
  yield* transaction(
    Effect.gen(function* () {
      const found = yield* describe(id);
      if (!found || found.order.status !== "placed") return;
      yield* refuseWhileOut(found.parcels);
      yield* endOrder(found, true);
    }),
  );
});

/** The payment engine gives the money back, and tells the order that it is cancelled. */
export const cancelOrder = Effect.fn("orders.cancel")(function* ({
  id,
}: InputOf<typeof orders, "cancel">) {
  const order = yield* placedOrder(id);
  if (order.status === "cancelled") return;
  if (order.pay_by === "cash") return yield* cancelCashOrder(order);
  if (order.payment_id === null) return;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: null,
    keep: false,
    once: null,
    cause: staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
  });
});
