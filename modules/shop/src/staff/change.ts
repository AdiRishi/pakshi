import { partsOfPlace, type Place, readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { isEmailAddress, newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, staffReader, staffRefusal } from "@repo/module/runtime";
import { Books, startRefund } from "@repo/payments";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { writeAddress } from "../orders/rows.ts";
import { personOf } from "../orders/steps.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { writeOrderTerms } from "../orders/terms.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { onlyIf, paidOrder, placedOrder, saveOnce } from "./refuse.ts";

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
