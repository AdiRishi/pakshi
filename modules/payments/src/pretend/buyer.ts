import { readerOf } from "@repo/definition/texts";
import { Call, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { confirm } from "../page/confirm.ts";
import { languageOf } from "../page/look.ts";
import { offerFor, textOf } from "../page/offer.ts";
import { startRefund } from "../refunding/refund.ts";
import { settle } from "../settling/settle.ts";
import { needsAccount } from "../starting/buyer.ts";
import { saleOf } from "../starting/sale.ts";
import { pretendBank } from "./bank.ts";
import { inDatabase } from "./store.ts";

export type Outcome = "paid" | "declined" | "cancelled";

const missing = (message: string) => new Refusal({ code: "not_found", message });

/**
 * Does on the payment page what a buyer does, for `pakshi/testing`. It answers with the path of the
 * site that they come back to.
 */
export const payAsBuyer = Effect.fnUntraced(function* (url: string, outcome: Outcome) {
  const { searchParams, pathname } = new URL(url);
  const secret = searchParams.get("pay") ?? pathname.split("/")[3] ?? "";
  const { sql, payments } = yield* Books;
  const [payment] = yield* payments.find(sql`secret = ${secret}`);
  // With nothing to pay, the address is the site's own page.
  if (!payment) {
    if (pathname.startsWith("/pakshi/")) return yield* missing(`There is no payment at ${url}.`);
    return withoutPayment(url);
  }
  if (payment.accountId === null && (yield* needsAccount(saleOf(payment))))
    return yield* missing(
      "The buyer must sign in on this page, so start the payment as a visitor.",
    );
  yield* agree(payment, outcome);
  const latest = yield* payments.one(payment.id);
  const isPaid = latest?.state !== "open" && latest?.state !== "closed";
  return withoutPayment(new URL(isPaid ? payment.returnTo : payment.cameFrom, url).href);
});

const withoutPayment = (address: string) => {
  const url = new URL(address);
  url.searchParams.delete("payment");
  return `${url.pathname}${url.search}`;
};

const agree = Effect.fnUntraced(function* (payment: Payment, outcome: Outcome) {
  if (payment.state !== "open" || outcome === "cancelled") return;
  const at = yield* Clock.currentTimeMillis;
  const email = payment.buyerEmail ?? "buyer@home.example";
  const shown = yield* offerFor({ ...payment, buyerEmail: email }, at);
  if (shown.kind !== "offer") return;
  const { next, ...way } = yield* confirm(payment, {
    at,
    seen: textOf(shown.offer),
    payer: {
      accountId: payment.accountId,
      guest: payment.guest,
      email,
      name: null,
      place: null,
      language: (yield* languageOf(payment, readerOf("en", {}))).tag,
    },
    beside: "keep",
  });
  if (next === "gone") return yield* missing("Somebody else has the place, so nobody can pay.");
  if (next !== "provider" || !("entrance" in way)) return;
  const bank = pretendBank(yield* inDatabase);
  const { sql, attempts, payable } = yield* Books;
  const open = yield* attempts.find(sql`payment_id = ${payment.id} AND ${payable}`);
  const attempt = open.at(-1);
  if (!attempt) return;
  if (outcome === "paid") yield* bank.pay(attempt.id);
  yield* settle(attempt.id);
});

/** Gives back all of a payment, as `site.payments.refund(id)` does. */
export const refundAsStaff = Effect.fnUntraced(function* (id: string) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return yield* missing(`There is no payment ${id}.`);
  const call = yield* Call;
  yield* startRefund({
    target: { payment: id },
    amount: null,
    keep: false,
    once: null,
    cause: { _tag: "site" },
  }).pipe(Effect.provideService(Call, { ...call, extension: payment.extension }));
});

/** The bank refuses every charge without the buyer from now on. */
export const declineRenewals = Effect.gen(function* () {
  yield* pretendBank(yield* inDatabase).feel({ charges: "declined" });
});
