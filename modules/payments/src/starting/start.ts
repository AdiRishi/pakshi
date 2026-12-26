import { Access } from "@repo/access";
import { Accounts } from "@repo/accounts";
import { inEnglish } from "@repo/definition/texts";
import { newSecret } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, rowsOf, transaction, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { boughtInParts, paidByName } from "../books/in-parts.ts";
import { moneyOf } from "../books/money-of.ts";
import type { Payment, Subscription } from "../books/rows.ts";
import { runningPlansOf } from "../books/running-plans.ts";
import type { payments } from "../contract/index.ts";
import { moneyText } from "../money-text.ts";
import type { Amount } from "../provider/index.ts";
import { checkKeys, providerNameFor, Providers } from "../providers.ts";
import { opensOf } from "../rules/opens.ts";
import {
  answersAgain,
  isTheirs,
  nothingToPay,
  purchaseName,
  type Sale,
} from "../rules/purchase.ts";
import { decide } from "../rules/taking-over.ts";
import { unusable } from "../sentences.ts";
import { deliver } from "../settling/arrive.ts";
import { siteTimeZone } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { manageUrl, payUrl, returnUrl } from "./addresses.ts";
import { purchasersOf, readBuyer, type KnownBuyer } from "./buyer.ts";
import { closePages, prepareHold, releaseOthers, type SaveGoods } from "./hold.ts";
import { invalid, readSale } from "./sale.ts";

/**
 * Finds or makes the payment for a purchase, and says where the visitor goes. It asks no provider
 * unless the terms change while somebody is on a provider's page.
 */
export const start = Effect.fn("payments.start")(function* (
  input: InputOf<typeof payments, "start">,
) {
  yield* providerNameFor(input.amount.$money[1]);
  return yield* startSale(input, yield* readSale(input), null);
});

/** A payment for an order of the shop. */
export interface GoodsSale {
  /** The ID of the order. */
  readonly goods: string;
  /** Names the payment among those of the order, such as "deposit". `null` if one pays for all of it. */
  readonly once: string | null;
  readonly title: string;
  readonly amount: Sale["amount"];
  readonly lines: Sale["lines"];
  readonly buyer: { readonly name: string | null; readonly email: string };
  /** Of the order. The page for paying it and its emails have the same. */
  readonly language: string;
  /** Where they go when they have paid, with the ID of the order in it. */
  readonly returnTo: string;
  /** The page of the shop for the address and the delivery. The buyer goes back there once nobody keeps the goods for them. */
  readonly cameFrom: string;
  readonly save: SaveGoods;
}

/**
 * Opens a payment for an order, or changes the one that is open under this name. What `save` gives is
 * saved with it, so the order and its price always belong together. Once it is paid, it leads to
 * `returnTo`.
 */
export const sell = Effect.fn("payments.sell")(function* ({ save, ...sold }: GoodsSale) {
  const { goods, once, title, amount, lines, buyer, language, returnTo, cameFrom } = sold;
  const sale: Sale = {
    title,
    taxCode: null,
    amount,
    first: null,
    lines,
    goods,
    bill: null,
    creates: [],
    opens: null,
    until: null,
    every: null,
    times: null,
    for: null,
    once,
  };
  return yield* startSale(
    { buyer: { ...buyer, place: null }, language, returnTo, cameFrom, metadata: {} },
    sale,
    save,
  );
});

/** What staff ask somebody to pay, for nothing that the site sells itself. */
export interface Bill {
  /** Names it, so that asking twice makes one. */
  readonly bill: string;
  readonly title: string;
  readonly amount: Sale["amount"];
  readonly buyer: { readonly name: string | null; readonly email: string | null };
  readonly language: string;
}

export const startBill = ({ bill, title, amount, buyer, language }: Bill) =>
  startSale(
    { buyer: { ...buyer, place: null }, language, returnTo: "/", cameFrom: "/", metadata: {} },
    {
      title,
      taxCode: null,
      amount,
      first: null,
      lines: [],
      goods: null,
      bill,
      creates: [],
      opens: null,
      until: null,
      every: null,
      times: null,
      for: null,
      once: null,
    },
    null,
  );

interface Asked extends Pick<
  InputOf<typeof payments, "start">,
  "buyer" | "returnTo" | "cameFrom" | "metadata"
> {
  /** Without it, the browser of whoever pays says it. */
  readonly language?: string;
}

const startSale = Effect.fnUntraced(function* (
  input: Asked,
  sale: Sale,
  saveGoods: SaveGoods | null,
) {
  const provider = yield* providerNameFor(sale.amount.currency);
  if (sale.amount.minorUnits > 0) yield* checkKeys(sale.amount.currency);
  yield* checkLeast(provider, sale.amount);
  if (sale.first !== null) yield* checkLeast(provider, { ...sale.amount, minorUnits: sale.first });
  const buyer = yield* readBuyer(sale, input.buyer);
  if (sale.creates.length && sale.amount.minorUnits === 0 && buyer.email === null)
    return yield* invalid(
      "A sale that creates something for nothing needs an email.",
      "Pass buyer: { email }.",
    );
  const nothing = yield* hasNothingToPay(sale, buyer);
  if (nothing !== null)
    return {
      id: nothing.payment,
      url:
        nothing.plan === null
          ? yield* returnUrl(input.returnTo, { id: nothing.payment, goods: sale.goods })
          : yield* manageUrl(nothing.plan),
    };

  for (;;) {
    const opened = yield* open(input, sale, buyer, saveGoods);
    if (opened) return opened;
  }
});

/** Nobody could pay less than a provider charges, so the site hears of it at once. */
const checkLeast = Effect.fnUntraced(function* (name: string, amount: Amount) {
  if (amount.minorUnits === 0) return;
  // Its keys are there, so nobody can expect this to fail.
  const provider = yield* Effect.orDie((yield* Providers).get(name));
  const least = provider.least(amount.currency);
  if (amount.minorUnits < least)
    return yield* new Refusal({
      code: "invalid",
      message: `${provider.name} charges no less than ${moneyText({ ...amount, minorUnits: least }, "en")}.`,
      says: forStaff.said("ask.least", { amount: { ...amount, minorUnits: least } }),
    });
});

/**
 * They own what it opens, have the same plan already, or pay for it in parts. `plan` is one whose page
 * says something that they have to know, such as until when it is paused.
 */
const hasNothingToPay = Effect.fnUntraced(function* (sale: Sale, buyer: KnownBuyer) {
  const access = yield* Access;
  const { accountId } = buyer;
  const owns = accountId === null ? {} : opensOf(yield* access.forGood(accountId));
  if (nothingToPay(sale, owns) === "owned") return { payment: crypto.randomUUID(), plan: null };
  const paid = yield* paidByName(sale);
  if (paid !== null) return { payment: paid, plan: null };
  const known = yield* boughtInParts(accountId, sale);
  // The payment page tells anybody else that nobody has to pay it.
  const inParts = known && isTheirs(known, buyer) ? known : null;
  if (sale.every === null) return inParts && { payment: planPayment(inParts), plan: inParts };
  const now = yield* Clock.currentTimeMillis;
  const { plans } = yield* runningPlansOf(buyer, sale.for, now);
  const decision = decide(
    {
      opens: sale.opens,
      record: sale.for,
      once: sale.once,
      amount: sale.amount.minorUnits,
      currency: sale.amount.currency,
      every: sale.every,
      times: sale.times,
      first: sale.first,
      buyer,
      creates: sale.creates.length > 0,
    },
    plans,
    { now, timeZone: yield* siteTimeZone, owns, least: 0 },
  );
  if (decision.kind === "owned" && !decision.stops.length)
    return { payment: crypto.randomUUID(), plan: null };
  if (decision.kind !== "same") return inParts && { payment: planPayment(inParts), plan: inParts };
  const one = yield* (yield* Books).subscriptions.one(decision.plan);
  return {
    payment: one?.lastPayment ?? one?.nextPayment ?? crypto.randomUUID(),
    plan: one?.pausedUntil == null ? null : one,
  };
});

const planPayment = ({ lastPayment }: Subscription) => lastPayment ?? crypto.randomUUID();

/** Finds or makes the payment. `null` if something changed it meanwhile, so that it starts again. */
const open = Effect.fnUntraced(function* (
  input: Asked,
  sale: Sale,
  buyer: KnownBuyer,
  saveGoods: SaveGoods | null,
) {
  const { payments, note } = yield* Books;
  const { extension, visitor } = yield* Call;
  yield* checkCurrency(sale);
  const names = (
    sale.for || sale.goods !== null || sale.bill !== null ? [null] : purchasersOf(buyer)
  ).flatMap((purchaser) => purchaseName(sale, purchaser, extension) ?? []);
  const findKnown = knownPayments(names, sale, buyer);
  const known = yield* findKnown;
  const settled = known.find((payment) => answersAgain(payment, sale));
  if (settled) return { id: settled.id, url: yield* returnUrl(input.returnTo, settled) };

  const opened = known.find(({ state }) => state === "open") ?? null;
  // A record has one bill of a name, whoever pays. Starting it again takes it from nobody.
  const isOthers =
    opened !== null && sale.for !== null && visitor !== null && !mayTakeOver(opened, buyer);
  const isSameBuyer =
    isOthers ||
    !buyer.emailIsGiven ||
    opened?.buyerEmail == null ||
    opened.buyerEmail.toLowerCase() === buyer.email?.toLowerCase();
  if (opened) {
    const isChanged = !isSameBuyer || !hasSameTerms(opened, sale) || (yield* Call).files.length > 0;
    if (isChanged && (yield* closePages(opened)))
      return { id: opened.id, url: yield* returnUrl(input.returnTo, opened) };
  }

  const kept = isSameBuyer ? opened : null;
  const row = kept
    ? isOthers
      ? nextTerms(kept, kept, sale, nobodyNew)
      : nextTerms(kept, input, sale, buyer)
    : newPayment(
        input,
        sale,
        { ...buyer, accountId: yield* memberFor(sale, buyer) },
        {
          purchase: names[0] ?? null,
          extension,
          createdAt: yield* Clock.currentTimeMillis,
          language: input.language ?? (yield* Call).release.definition.languages[0],
        },
      );
  const hold = yield* prepareHold(row, sale, kept, saveGoods);
  const save = transaction(
    Effect.gen(function* () {
      if (!isUnchanged(known, yield* findKnown)) return false;
      if (kept) {
        const { version: _, ...terms } = row;
        yield* payments.update(row.id, terms);
      } else {
        if (opened) yield* payments.close(opened.id, "other_buyer");
        yield* payments.insert(row);
        const { staff } = yield* Call;
        yield* note(
          { payment: row.id },
          sale.bill !== null && staff
            ? { _tag: "asked", staff: staff.name, title: row.title }
            : { _tag: "started", title: row.title },
        );
      }
      yield* hold;
      return true;
    }),
  );
  const isSaved = yield* Effect.catchTag(save, "Refusal", (refusal) =>
    // Another payment of theirs may have the place, and that one never stops them.
    Effect.flatMap(releaseOthers(row, buyer), (released) =>
      released ? save : Effect.fail(refusal),
    ),
  );
  if (!isSaved) return null;
  if (row.price > 0) return { id: row.id, url: yield* payUrl(row) };
  yield* saveForNothing(row.id);
  return { id: row.id, url: yield* returnUrl(input.returnTo, row) };
});

/**
 * The account that a new payment is for. The business can write a bill to an address that somebody has
 * signed in with, and then they find it at once. A plan waits for whoever has the card.
 */
const memberFor = Effect.fnUntraced(function* (
  { every }: Sale,
  { accountId, email, emailIsGiven }: KnownBuyer,
) {
  const isWritten = emailIsGiven && (yield* Call).visitor === null && every === null;
  if (accountId !== null || email === null || !isWritten) return accountId;
  return yield* (yield* Accounts).findByEmail(email, { proven: true });
});

/** Says nothing about who buys, so that what is known stays. */
const nobodyNew: KnownBuyer = {
  accountId: null,
  guest: null,
  email: null,
  name: null,
  place: null,
  emailIsGiven: false,
  nameIsGiven: false,
};

/** Whether an open payment is theirs, or nobody's yet. The business can have sent it to their address. */
const mayTakeOver = (payment: Payment, buyer: KnownBuyer) => {
  const { accountId, guest, buyerEmail } = payment;
  if (accountId !== null || guest !== null) return isTheirs(payment, buyer);
  const isToThem =
    buyer.accountId !== null &&
    !buyer.emailIsGiven &&
    buyerEmail?.toLowerCase() === buyer.email?.toLowerCase();
  return buyerEmail === null || isToThem;
};

/** The payments of this buyer for the same purchase that aren't over. */
const knownPayments = Effect.fnUntraced(function* (
  names: readonly string[],
  sale: Sale,
  buyer: KnownBuyer,
) {
  if (!names.length) return [];
  const { sql, payments } = yield* Books;
  const found = yield* payments.find(sql`${sql.in("purchase", names)}
    AND state IN ('open', 'processing', 'waiting', 'paid')`);
  // What their browser started before is theirs only if it moved to their account.
  return sale.for === null && buyer.accountId !== null
    ? found.filter((payment) => payment.accountId === buyer.accountId)
    : found;
});

const isUnchanged = (before: readonly Payment[], now: readonly Payment[]) =>
  before.length === now.length &&
  before.every(({ id, version }, index) => now[index]?.id === id && now[index].version === version);

/** Records are saved at once, and `payment.paid` is sent. */
const saveForNothing = Effect.fnUntraced(function* (id: string) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return;
  yield* deliver(payment, null, null).pipe(
    Effect.catchTag("NotAsAgreed", ({ because }) =>
      Effect.fail(invalid(`It wasn't saved: ${inEnglish(unusable(because))}.`)),
    ),
  );
}, transaction);

const readCurrency = rowsOf(Schema.Struct({ currency: Schema.String }));

/** Everything for one record is paid in one currency, so that it can be added up. */
const checkCurrency = Effect.fnUntraced(function* (sale: Sale) {
  if (!sale.for) return;
  const { sql } = yield* Books;
  const { collection, id } = sale.for;
  const [other] = yield* readCurrency(sql`SELECT currency FROM payments
    WHERE state IN ('processing', 'paid') AND currency <> ${sale.amount.currency}
      AND ${moneyOf(sql, { collection, id })} LIMIT 1`);
  if (other)
    return yield* invalid(
      `This record was paid in ${other.currency}, so it can't have a payment in ${sale.amount.currency}.`,
      "Use the same currency for everything that is paid for one record.",
    );
});

const hasSameTerms = (
  payment: Payment,
  { title, amount, first, lines, opens, until, every, times }: Sale,
) =>
  payment.title === title &&
  payment.price === amount.minorUnits &&
  payment.firstPrice === first &&
  payment.currency === amount.currency &&
  payment.every === every &&
  payment.times === times &&
  payment.opensUntil === until &&
  Equal.equals(payment.lines, lines) &&
  Equal.equals(payment.opens, opens);

/** What an account has belongs to no browser as well. */
const ownerOf = (known: Payment, buyer: KnownBuyer) => {
  const accountId = buyer.accountId ?? known.accountId;
  return { accountId, guest: accountId === null ? (known.guest ?? buyer.guest) : null };
};

const nextTerms = (
  known: Payment,
  { returnTo, cameFrom, metadata, language = known.language }: Omit<Asked, "buyer">,
  sale: Sale,
  buyer: KnownBuyer,
): Payment => ({
  ...known,
  language,
  title: sale.title,
  taxCode: sale.taxCode,
  price: sale.amount.minorUnits,
  firstPrice: sale.first,
  amount: sale.first ?? sale.amount.minorUnits,
  currency: sale.amount.currency,
  terms: hasSameTerms(known, sale) ? known.terms : known.terms + 1,
  lines: sale.lines,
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

const newPayment = (
  { returnTo, cameFrom, metadata }: Asked,
  sale: Sale,
  buyer: KnownBuyer,
  more: Pick<Payment, "purchase" | "extension" | "createdAt" | "language">,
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
  lines: sale.lines,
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
