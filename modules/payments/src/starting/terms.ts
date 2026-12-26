import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import * as Equal from "effect/Equal";

import type { Payment } from "../books/rows.ts";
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

/** Whether a buyer who sees the page of this payment would agree to the same. */
export const hasSameTerms = (
  payment: Payment,
  { title, amount, first, opens, until, every, times }: Sale,
) =>
  payment.title === title &&
  payment.price === amount.minorUnits &&
  payment.firstPrice === first &&
  payment.currency === amount.currency &&
  payment.every === every &&
  payment.times === times &&
  payment.opensUntil === until &&
  Equal.equals(payment.opens, opens);

/** What an account has belongs to no browser as well. */
const ownerOf = (known: Payment, buyer: KnownBuyer) => {
  const accountId = buyer.accountId ?? known.accountId;
  return { accountId, guest: accountId === null ? (known.guest ?? buyer.guest) : null };
};

/** The payment as it is once the sale has other terms. */
export const nextTerms = (
  known: Payment,
  { returnTo, cameFrom, metadata, language, followsBrowser }: Omit<Asked, "buyer"> & Spoken,
  sale: Sale,
  buyer: KnownBuyer,
): Payment => ({
  ...known,
  language,
  followsBrowser,
  title: sale.title,
  taxCode: sale.taxCode,
  price: sale.amount.minorUnits,
  firstPrice: sale.first,
  amount: sale.first ?? sale.amount.minorUnits,
  currency: sale.amount.currency,
  terms: hasSameTerms(known, sale) ? known.terms : known.terms + 1,
  opens: sale.opens,
  opensUntil: sale.until,
  times: sale.times,
  deal: null,
  buyerName: buyer.name ?? known.buyerName,
  nameIsGiven: buyer.name === null ? known.nameIsGiven : buyer.nameIsGiven,
  buyerEmail: (buyer.emailIsGiven ? null : known.buyerEmail) ?? buyer.email,
  buyerPlace: buyer.place ?? known.buyerPlace,
  ...ownerOf(known, buyer),
  metadata,
  returnTo,
  cameFrom,
});

export const newPayment = (
  { returnTo, cameFrom, metadata }: Asked,
  sale: Sale,
  buyer: KnownBuyer,
  more: Pick<Payment, "purchase" | "extension" | "createdAt"> & Spoken,
): Payment => ({
  ...more,
  id: crypto.randomUUID(),
  secret: newSecret(20),
  title: sale.title,
  taxCode: sale.taxCode,
  price: sale.amount.minorUnits,
  firstPrice: sale.first,
  amount: sale.first ?? sale.amount.minorUnits,
  currency: sale.amount.currency,
  credit: 0,
  terms: 0,
  refunded: 0,
  goods: sale.goods,
  bill: sale.bill,
  creates: sale.creates.map(({ collection, id }) => ({ collection, id })),
  heldUntil: null,
  opens: sale.opens,
  opensUntil: sale.until,
  every: sale.every,
  times: sale.times,
  forCollection: sale.for?.collection ?? null,
  forId: sale.for?.id ?? null,
  once: sale.once,
  buyerName: buyer.name,
  nameIsGiven: buyer.nameIsGiven,
  buyerEmail: buyer.email,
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
});
