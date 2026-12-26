import { describeThing, moneyText } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { ask, Database, readerFor, Refusal } from "@repo/module/runtime";
import { type OrderPayment, orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { orderUrl } from "../order-page/url.ts";
import { missingOf } from "../stock/allocation.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { carryOut } from "./carry-out.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { endHolds, holdLonger } from "./holds.ts";
import { parcelsOf } from "./parcels.ts";
import { costOf, itemsIn, linesOf, orderById } from "./rows.ts";
import { awaitMoney, cancelOrder, type Described, payOrder, placeOrder } from "./steps.ts";
import { stockNotices } from "./stock-notice.ts";

type Hooks = NonNullable<(typeof orderMoney)["hooks"]>;
type Told<Name extends keyof Hooks> = Hooks[Name]["input"]["Type"];

const describe = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  // Nobody paid it for a month, so it was deleted.
  if (!order) return null;
  return {
    order,
    lines: (yield* linesOf([id])).get(id) ?? [],
    parcels: (yield* parcelsOf([id])).get(id) ?? [],
  } satisfies Described;
});

/** Money of the buyer that is still there. An order for nothing has a payment of nothing. */
const isThere = ({ state, amount, refunded, isCancelled, isMistaken }: OrderPayment) =>
  state === "paid" && !isCancelled && !isMistaken && (amount === 0 || refunded < amount);

const cancelledAlready = new Refusal({
  code: "not_found",
  message: "This order is cancelled.",
  says: forStaff.said("order.isCancelled"),
});

/**
 * The order follows its money, inside the transaction that changes it. It is placed once money is there
 * or on its way, also if that comes late, and paid once the money covers all of it.
 */
export const followMoney = Effect.fnUntraced(function* ({ order: id }: Told<"changed">) {
  const { sql } = yield* Database;
  const found = yield* describe(id);
  if (!found) return;
  const payments = yield* ask(orderMoney, "of", { order: id });
  const there = payments.filter(isThere);
  const onItsWay = payments.find(({ state }) => state === "processing");
  const open = payments.find(({ state }) => state === "open");
  if (found.order.status === "cancelled") {
    if (open || there.length) return yield* cancelledAlready;
    return;
  }

  const arrived = there.reduce((sum, { amount, refunded }) => sum + amount - refunded, 0);
  const last = there.at(-1);
  const isCovered = last !== undefined && arrived >= costOf(found.lines).total;
  const current = isCovered ? last : (onItsWay ?? open ?? last);
  if (current) yield* sql`UPDATE shop_orders SET payment_id = ${current.id} WHERE id = ${id}`;

  if (found.order.status === "draft") {
    if (!last && !onItsWay) {
      yield* carryOut(
        open?.until == null ? yield* endHolds(id) : yield* holdLonger(found.order, open.until),
      );
      return;
    }
    yield* placeOrder(found);
  }
  const now = (yield* describe(id)) ?? found;
  const { order } = now;
  const waits = order.paid_at === null;
  if (isCovered) {
    if (waits) yield* payOrder(now, last.paidAt ?? (yield* Clock.currentTimeMillis));
    return;
  }
  const isHere = ["unsent", "packed", "part_sent"].includes(order.fulfilment_state);
  const isNeverPaid = payments.every(({ state, isMistaken }) => state === "closed" || isMistaken);
  const wasPaid = !waits || payments.some(({ isMistaken }) => isMistaken);
  if (onItsWay) {
    if (waits && order.pay_until !== null) yield* awaitMoney(order, null);
  } else if (open) {
    // The money never came. An order that nobody has sent waits for it again.
    if (waits ? order.pay_until !== open.until : isHere) yield* awaitMoney(order, open.until);
  } else if (
    !last &&
    (waits || (isHere && isNeverPaid) || payments.some(({ isCancelled }) => isCancelled))
  )
    yield* cancelOrder(now, wasPaid);
});

/** Whether the clock ends an order after the last day to pay it. */
export const endsUnpaid = Effect.fnUntraced(function* ({ order: id }: Told<"ends">) {
  const order = yield* orderById(id);
  return order !== null && order.pay_until !== null && order.fulfilment_state === "unsent";
});

/** What was in the order, and where it goes or where the buyer collects it. */
export const describeOnReceipt = Effect.fnUntraced(function* ({
  order: id,
  language,
}: Told<"receipt">) {
  const found = yield* describe(id);
  if (!found || found.order.status === "cancelled") return [];
  const { order, lines } = found;
  const reader = yield* readerFor(language);
  const say = forVisitors.in(reader);
  const money = (minorUnits: number) => moneyText(minorUnits, order.currency, reader.locale);
  const { code } = order;
  const { delivery, taxes } = costOf(lines);
  const percent = new Intl.NumberFormat(reader.locale, {
    style: "percent",
    maximumFractionDigits: 4,
  });
  const included = taxes
    .filter(({ amount }) => amount > 0)
    .map(({ name, ppm, amount }) =>
      say("mail.tax", {
        name,
        percent: percent.format(ppm / 1_000_000),
        amount: { minorUnits: amount, currency: order.currency },
      }),
    );
  const missing = yield* missingOf([id]);
  const notices = itemsIn(lines).flatMap((line) =>
    stockNotices({ ...line, ...missing(line) }, say),
  );
  const things = itemsIn(lines).map((line) => {
    const thing = describeThing(line);
    return [code === null ? thing : say("withCode", { thing, code }), money(line.value)] as const;
  });
  const table: EmailPart = {
    table: [...things, [delivery.title, money(delivery.price)] as const],
  };
  const where = order.collects
    ? whereToCollect(yield* placeOf(order, delivery.title), reader)
    : whereItGoes(order.address, order.name ?? "", reader);
  const tax: readonly EmailPart[] = included.length
    ? [{ small: say("mail.taxes", { taxes: { all: included } }) }]
    : [];
  const page: EmailPart = {
    link: { label: say("page.see"), url: (yield* orderUrl(order)).href },
  };
  return [table, ...notices.map((text) => ({ text })), ...tax, page, ...where];
});
