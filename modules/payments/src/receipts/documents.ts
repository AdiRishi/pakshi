import { million } from "@repo/definition/numbers";
import { exact, partOf, ppmOf, sumOf } from "@repo/definition/numbers/server";
import { Email } from "@repo/email";
import { documentLine, type TaxEntry } from "@repo/invoices/amounts";
import { invoices } from "@repo/invoices/contract";
import type { InputOf } from "@repo/module/contract";
import { ask, Database, Jobs, readerFor, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { doAt, documentJob, lateDocumentJob } from "../jobs.ts";
import { isTestAccount } from "../provider-tools/account.ts";
import { personOf } from "../starting/people.ts";
import { announce } from "./announce.ts";
import { lateCreditNoteEmail, lateInvoiceEmail } from "./emails.ts";

/** What invoices know a payment by, beside its ID. */
const source = "payments";

type Ready = NonNullable<(typeof invoices)["hooks"]>["ready"]["input"]["Type"];

type Tax = NonNullable<Payment["tax"]>;

function taxIn({ name, percent }: Tax, amount: number): TaxEntry {
  const ppm = ppmOf(percent);
  return {
    name,
    ppm,
    of: ppm,
    base: amount,
    amount: partOf(amount, ppm, million + ppm),
  };
}

/** What was sold, at what the buyer paid. What an older plan was still worth is a discount. */
function lineOf({ title, taxCode, amount, credit }: Payment, tax: Tax) {
  const price = sumOf([amount, credit]);
  return documentLine(
    {
      source: "all",
      title,
      detail: "",
      code: taxCode,
      unit: null,
      unitNet: exact(price).minus(taxIn(tax, price).amount).units,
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

/** An email address stands for a buyer only if nobody knows their name. */
const buyerOf = Effect.fnUntraced(function* ({
  buyerName,
  buyerEmail,
  buyerPlace: place,
  billing,
  accountId,
}: Payment) {
  if (billing) return billing;
  const person = accountId === null ? null : yield* personOf(accountId);
  return {
    kind: "individual" as const,
    name: buyerName ?? person?.name ?? buyerEmail ?? "",
    place,
  };
});

const issue = Effect.fnUntraced(function* (
  payment: Payment,
  document: Pick<InputOf<typeof invoices, "issue">, "once" | "kind" | "suppliedAt" | "lines">,
) {
  const { id: sourceId, currency, language } = payment;
  const issuing = ask(invoices, "issue", {
    ...document,
    source,
    sourceId,
    ...(payment.paidBy !== null && { sourceAttempt: payment.paidBy }),
    issuer: null,
    currency,
    language,
    buyer: yield* buyerOf(payment),
    place: null,
    ...(payment.billing &&
      payment.buyerPlace && {
        customerRegion: { country: payment.buyerPlace.country, region: payment.buyerPlace.region },
      }),
  });
  yield* (yield* Database).transaction(issuing);
  return yield* ask(invoices, "attach", { once: document.once });
});

const invoiceName = (payment: string) => `${source}:${payment}`;
/** Staff corrected an invoice, and named that themselves. */
export const correctionName = (once: string) => `${source}:correction:${once}`;
const creditNoteName = (news: string) => `${source}:${news}`;

/**
 * The invoice of a payment that arrived. `null` for a payment without a tax, for an order of the shop, and
 * while it waits for its number. It can run any number of times.
 */
export const invoiceFor = Effect.fnUntraced(function* (payment: Payment) {
  const { id, tax, amount, paidAt } = payment;
  if (!tax || amount === 0 || (yield* isTest(payment))) return null;
  return yield* issue(payment, {
    once: invoiceName(id),
    kind: "invoice",
    suppliedAt: paidAt ?? (yield* Clock.currentTimeMillis),
    lines: [lineOf(payment, tax)],
  });
});

/**
 * The credit note for what went back of a payment, as `news` tells it. Its invoice decides whether
 * there is one, and never what the site says about its tax today. `null` without an invoice.
 */
export const creditNoteFor = Effect.fnUntraced(function* (
  payment: Payment,
  { news, back }: { readonly news: string; readonly back: number },
) {
  // Whoever sold the goods writes their documents.
  if (payment.goods !== null) return null;
  const { sql } = yield* Books;
  const { outstanding } = yield* Jobs;
  const [missing] = yield* sql`SELECT 1 FROM payments_news
    WHERE payment_id = ${payment.id} AND what = 'paid'
      AND (told_at IS NULL OR id IN (${outstanding(documentJob)}))`;
  // Its invoice comes first if that still waits or has failed. Staff can have dismissed it.
  if (missing) yield* invoiceFor(payment);
  return yield* issue(payment, {
    once: creditNoteName(news),
    kind: "credit_note",
    suppliedAt: yield* Clock.currentTimeMillis,
    lines: { back },
  });
});

const readTold = rowsOf(
  Schema.Struct({ id: Schema.String, payment: Schema.String, told_at: Schema.NullOr(Schema.Int) }),
);

/**
 * A document can have its number after the email that should have brought it. Then the buyer gets it in
 * an email of its own.
 */
export const sendIfLate = Effect.fnUntraced(function* ({
  once,
  source: from,
  sourceId,
  kind,
  wasDeferred,
}: Ready) {
  const nothing = { sends: false };
  if (from !== source) return nothing;
  const prefix = correctionName("");
  if (once.startsWith(prefix)) {
    // The credit may be refused even when the replacement is accepted.
    if (kind === "invoice") {
      const correction = once.slice(prefix.length, -":invoice".length);
      yield* announce({ _tag: "invoice_corrected", correction }, [correction], {
        payment: sourceId,
      });
    } else if (wasDeferred) {
      yield* doAt(lateDocumentJob, once);
      return { sends: true };
    }
    return nothing;
  }
  const { sql, payments } = yield* Books;
  const [news] = yield* readTold(
    kind === "invoice"
      ? sql`SELECT id, payment_id AS payment, told_at FROM payments_news
          WHERE payment_id = ${sourceId} AND what = 'paid'`
      : sql`SELECT id, payment_id AS payment, told_at FROM payments_news
          WHERE id = ${once.slice(creditNoteName("").length)}`,
  );
  const payment = yield* payments.one(sourceId);
  // One that is forgotten was told long ago.
  if ((!wasDeferred && news && news.told_at === null) || payment?.buyerEmail == null)
    return nothing;
  yield* doAt(lateDocumentJob, once);
  return { sends: true };
});

/** The replacement invoice and its credit note if the buyer can have it too. */
export const findCorrection = Effect.fnUntraced(function* (once: string) {
  const name = correctionName(once);
  const invoice = yield* ask(invoices, "attach", { once: `${name}:invoice` });
  if (!invoice) return null;
  const credit = yield* ask(invoices, "attach", { once: `${name}:credit_note` });
  return { credit, invoice };
});

/** Sends the buyer a document that came after its receipt. */
export const sendLateDocument = Effect.fnUntraced(function* (once: string) {
  const found = yield* ask(invoices, "attach", { once });
  if (!found) return yield* Effect.die(new Error(`${once} has no document.`));
  const { sourceId } = yield* ask(invoices, "get", { id: found.id });
  const payment = yield* (yield* Books).payments.one(sourceId);
  if (payment?.buyerEmail == null) return;
  yield* (yield* Email).tell(
    found.kind === "invoice" ? lateInvoiceEmail : lateCreditNoteEmail,
    { title: payment.title, document: found },
    {
      to: payment.buyerEmail,
      reader: yield* readerFor(payment.language),
      once: `${source}:late:${once}`,
      secret: false,
      attachments: found.file ? [found.file] : [],
    },
  );
});
