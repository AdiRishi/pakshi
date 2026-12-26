import { dayOf } from "@repo/definition/values";
import { invoices } from "@repo/invoices/contract";
import { documentLine, type TaxEntry } from "@repo/invoices/rules";
import { ask, Call, Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { isTestAccount } from "../provider-tools/account.ts";

const million = 1_000_000;

/** What the site says about its tax. Every price includes it. */
interface Tax {
  readonly name: string;
  readonly percent: number;
}

function taxIn({ name, percent }: Tax, amount: number): TaxEntry {
  const ppm = Math.round(percent * 10_000);
  return {
    name,
    ppm,
    of: ppm,
    base: amount,
    amount: Math.round((amount * ppm) / (million + ppm)),
  };
}

/** What was sold, at what the buyer paid. What an older plan was still worth is a discount. */
function lineOf({ title, amount, credit }: Payment, tax: Tax) {
  const price = amount + credit;
  return documentLine(
    {
      source: "all",
      title,
      detail: "",
      code: null,
      unit: null,
      unitNet: price - taxIn(tax, price).amount,
      noTax: null,
      isDiscounted: credit > 0,
    },
    { units: 1, value: amount, taxes: [taxIn(tax, amount)] },
    true,
  );
}

/** Nobody can invoice what was only a test of the site's own keys. */
const isTest = Effect.fnUntraced(function* ({ paidBy }: Payment) {
  const attempt = yield* (yield* Books).attempts.one(paidBy);
  return attempt !== null && isTestAccount(attempt.account);
});

/**
 * The invoice of a payment that arrived, or the credit note for what went back of one. `null` for a
 * site without a tax, for an order of the shop, and while a document waits for its number. It can run
 * any number of times for the same `news`.
 */
export const documentFor = Effect.fnUntraced(function* (
  payment: Payment,
  { news, back }: { readonly news: string; readonly back: number | null },
) {
  const { payments, timeZone } = (yield* Call).release.definition;
  const { amount, currency, language, goods, buyerName, buyerEmail, paidAt } = payment;
  if (!payments?.tax || goods !== null || amount === 0 || (yield* isTest(payment))) return null;
  const once = `payments:${back === null ? payment.id : news}`;
  const suppliedAt = back === null ? paidAt : null;
  const issuing = ask(invoices, "issue", {
    once,
    kind: back === null ? "invoice" : "credit_note",
    source: "payments",
    sourceId: payment.id,
    issuer: null,
    currency,
    language,
    buyer: { name: buyerName ?? buyerEmail ?? "", place: null, taxNumber: null },
    // Nobody asks a buyer for an address here, and then the law takes that of the seller.
    place: null,
    suppliedOn: dayOf(suppliedAt ?? (yield* Clock.currentTimeMillis), timeZone),
    lines: back === null ? [lineOf(payment, payments.tax)] : { back },
  });
  yield* (yield* Database).transaction(issuing);
  return yield* ask(invoices, "attach", { once });
});
