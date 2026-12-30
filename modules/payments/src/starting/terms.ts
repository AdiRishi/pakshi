import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { type Payment, PaymentTerms } from "../books/rows.ts";
import type { payments } from "../contract/index.ts";
import type { Sale } from "../rules/purchase.ts";
import type { KnownBuyer } from "./buyer.ts";

/** What a sale says besides its terms. */
export type Asked = Pick<
  InputOf<typeof payments, "start">,
  "buyer" | "returnTo" | "cameFrom" | "metadata"
>;
/** The language of the page for paying and of the emails, and whether nobody knows it yet. */
export type Spoken = Pick<Payment, "language" | "followsBrowser">;

const termsOf = (sale: Sale): PaymentTerms => ({
  title: sale.title,
  tax: sale.tax,
  taxCode: sale.taxCode,
  price: sale.amount.minorUnits,
  firstPrice: sale.first,
  currency: sale.amount.currency,
  opens: sale.opens,
  opensUntil: sale.until,
  every: sale.every,
  times: sale.times,
});

const sameTerms = Schema.toEquivalence(PaymentTerms);

export const revisionOf = (known: Payment, sale: Sale, buyer: KnownBuyer) => {
  const accountId = buyer.accountId ?? known.accountId;
  const guest = accountId === null ? (known.guest ?? buyer.guest) : null;
  const terms = termsOf(sale);
  const buyerEmail = (buyer.emailIsGiven ? null : known.buyerEmail) ?? buyer.email;
  const unchanged =
    sameTerms(known, terms) &&
    accountId === known.accountId &&
    guest === known.guest &&
    buyerEmail?.toLowerCase() === known.buyerEmail?.toLowerCase();
  return { terms, accountId, guest, buyerEmail, unchanged };
};

/** The payment as it is once the sale has other terms. */
export const nextTerms = (
  known: Payment,
  { returnTo, cameFrom, metadata, language, followsBrowser }: Omit<Asked, "buyer"> & Spoken,
  sale: Sale,
  buyer: KnownBuyer,
): Payment => {
  const { terms, accountId, guest, buyerEmail, unchanged } = revisionOf(known, sale, buyer);
  return {
    ...known,
    ...terms,
    accountId,
    guest,
    language,
    followsBrowser,
    amount: terms.firstPrice ?? terms.price,
    terms: unchanged ? known.terms : crypto.randomUUID(),
    deal: null,
    buyerName: buyer.name ?? known.buyerName,
    nameIsGiven: buyer.name === null ? known.nameIsGiven : buyer.nameIsGiven,
    buyerEmail,
    billing: buyer.billing,
    buyerPlace: buyer.place ?? known.buyerPlace,
    metadata,
    returnTo,
    cameFrom,
  };
};

export const newPayment = (
  { returnTo, cameFrom, metadata }: Asked,
  sale: Sale,
  buyer: KnownBuyer,
  more: Pick<Payment, "purchase" | "extension" | "createdAt"> & Spoken,
): Payment => {
  const id = crypto.randomUUID();
  const terms = termsOf(sale);
  return {
    ...more,
    ...terms,
    id,
    secret: newSecret(20),
    amount: terms.firstPrice ?? terms.price,
    credit: 0,
    terms: id,
    refunded: 0,
    goods: sale.goods,
    bill: sale.bill,
    creates: sale.creates.map(({ collection, id }) => ({ collection, id })),
    heldUntil: null,
    forCollection: sale.for?.collection ?? null,
    forId: sale.for?.id ?? null,
    once: sale.once,
    buyerName: buyer.name,
    nameIsGiven: buyer.nameIsGiven,
    buyerEmail: buyer.email,
    billing: buyer.billing,
    buyerPlace: buyer.place,
    accountId: buyer.accountId,
    guest: buyer.accountId === null ? buyer.guest : null,
    metadata,
    returnTo,
    cameFrom,
    state: "open",
    failedAt: null,
    closedBecause: null,
    cancelledAt: null,
    mistaken: false,
    instead: null,
    subscriptionId: null,
    renewal: false,
    deal: null,
    dueOn: null,
    remindAt: null,
    paidBy: null,
    paidAt: null,
    version: 0,
  };
};
