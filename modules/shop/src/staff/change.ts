import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress, newSecret } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { invoices } from "@repo/invoices/contract";
import { readBusinessBuyer } from "@repo/invoices/rules";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  checkPerson,
  staffReader,
  staffRefusal,
  studioLanguage,
  transaction,
} from "@repo/module/runtime";
import { Books } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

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
import { prepareCancellation, reserveCancellation } from "./refunds.ts";
import { onlyIf, placedOrder, saveOnce } from "./refuse.ts";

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

export const correctInvoice = Effect.fn("orders.correctInvoice")(function* ({
  id,
  number,
  buyer: typed,
  once,
  reason,
}: InputOf<typeof orders, "correct_invoice">) {
  yield* checkPerson("orders.edit");
  yield* placedOrder(id);
  const buyer = readBusinessBuyer(typed);
  if (typeof buyer === "string") {
    const reader = yield* staffReader;
    const say = forStaff.in(reader);
    const message = studioLanguage(reader.tag) === "en" ? buyer : say("order.checkBilling");
    return yield* staffRefusal("invalid", message, {
      problems: [{ field: "buyer", path: "buyer", label: say("order.billing"), message }],
    });
  }
  const { credit_note, invoice } = yield* ask(invoices, "correct", {
    source: "shop",
    sourceId: id,
    once: `shop:${id}:billing:${JSON.stringify([number, once])}`,
    number,
    buyer,
    reason,
    billingOnly: true,
  });
  return {
    credit_note: Struct.pick(credit_note, ["id", "number"]),
    invoice: Struct.pick(invoice, ["id", "number"]),
  };
});

export const canChangeBeforeBalance = (order: OrderRow) =>
  order.status === "placed" &&
  order.released_at === null &&
  order.deposit !== null &&
  !order.paid_once &&
  !order.collects;

export const changeBuyer = Effect.fn("orders.changeBuyer")(function* ({
  id,
  revision,
  name: typed,
  email,
  phone,
  recipient,
  address,
}: InputOf<typeof orders, "change_buyer">) {
  const { sql, payments } = yield* Books;
  const order = yield* placedOrder(id);
  if (order.revision !== revision)
    return yield* staffRefusal("condition", forStaff.said("order.changed"));
  const name = typed.trim();
  if (!isEmailAddress(email))
    return yield* staffRefusal("invalid", forStaff.said("order.email"), { fields: ["email"] });
  if (address && address.country !== order.address?.country)
    return yield* staffRefusal("invalid", forStaff.said("order.country"));
  if (!name)
    return yield* staffRefusal("invalid", forStaff.said("order.name"), { fields: ["name"] });
  const place = order.collects ? null : yield* placeOf(address, phone);
  if (place) yield* checkRoute(order, place);
  const delivery = {
    address: place && writeAddress(place),
    ...(recipient !== undefined && { recipient: place && (recipient?.trim() || null) }),
  };
  const status =
    order.released_at === null
      ? hasStatus(sql, "unpaid")
      : hasStatus(sql, "to_send", "part_sent", "to_collect", "ready");
  const unchanged = yield* onlyIf(id, sql`revision = ${revision} AND (${status})`);
  if (order.released_at === null) {
    if (
      !canChangeBeforeBalance(order) ||
      name !== order.name ||
      email !== order.email ||
      (phone?.trim() || null) !== order.phone
    )
      return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
    return yield* saveOnce([
      unchanged,
      sql`UPDATE shop_orders SET ${sql.update(delivery)} WHERE id = ${id}`,
    ]);
  }
  const isReaddressed = email.toLowerCase() !== order.email?.toLowerCase();
  const person = isReaddressed
    ? yield* personOf({ ...order, email, name, phone: phone?.trim() || null })
    : order.person_id;
  yield* saveOnce([
    unchanged,
    sql`UPDATE shop_orders SET ${sql.update({
      name,
      email,
      phone: phone?.trim() || null,
      ...delivery,
      // Somebody else can have the emails that went to the old address.
      ...(isReaddressed && { link: newSecret(20) }),
      person_id: person,
    })} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { ...order, name, email, phone }),
    // Emails about the money go there too.
    payments.updateAll(sql`goods = ${id}`, { buyerName: name, buyerEmail: email }),
    ...(isReaddressed ? [yield* emailBuyer(id, newLink)] : []),
  ]);
}, transaction);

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

export const prepareCancel = Effect.fn("orders.prepareCancel")(function* ({
  id,
}: InputOf<typeof orders, "prepare_cancel">) {
  const order = yield* placedOrder(id);
  const { amount, checks } = yield* prepareCancellation(order);
  const refunds = [...checks.values()];
  return {
    left: wireMoney(amount, order.currency),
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
  const prepared = yield* prepareCancellation(order);
  yield* transaction(
    Effect.gen(function* () {
      const found = yield* describe(id);
      if (!found || found.order.status !== "placed") return;
      if (found.order.revision !== order.revision)
        return yield* staffRefusal("condition", forStaff.said("order.changed"));
      if (order.pay_by === "cash") yield* refuseWhileOut(found.parcels);
      yield* reserveCancellation(found, prepared);
      // No outstanding payment, as on an uncollected cash order.
      if ((yield* placedOrder(id)).status === "placed") yield* endOrder(found, true);
    }),
  );
});
