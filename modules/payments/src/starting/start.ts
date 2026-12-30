import { Access } from "@repo/access";
import { Accounts } from "@repo/accounts";
import type { InputOf } from "@repo/module/contract";
import { Call, hash, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { boughtInParts, paidByName } from "../books/in-parts.ts";
import { moneyOf } from "../books/money-of.ts";
import type { Payment, Subscription } from "../books/rows.ts";
import { runningPlansOf } from "../books/running-plans.ts";
import type { payments } from "../contract/index.ts";
import { checkKeys, providerNameFor } from "../providers.ts";
import { opensOf } from "../rules/opens.ts";
import {
  answersAgain,
  isTheirs,
  nothingToPay,
  purchaseName,
  type Sale,
} from "../rules/purchase.ts";
import { decide } from "../rules/taking-over.ts";
import { siteTax, siteTimeZone } from "../site.ts";
import { manageUrl, payUrl, returnUrl } from "./addresses.ts";
import { purchasersOf, readBuyer, type KnownBuyer } from "./buyer.ts";
import { closePages, prepareHold, releaseOthers } from "./hold.ts";
import { languageOfBuyer } from "./language.ts";
import { checkLeast } from "./least.ts";
import { deliverForNothing } from "./nothing.ts";
import { invalid, readSale } from "./sale.ts";
import { type Asked, newPayment, nextTerms } from "./terms.ts";

/**
 * Finds or makes the payment for a purchase, and says where the visitor goes. It asks no provider
 * unless the terms change while somebody is on a provider's page.
 */
export const start = Effect.fn("payments.start")(function* (
  input: InputOf<typeof payments, "start">,
) {
  return yield* startSale(input, yield* readSale(input));
});

/** What staff ask somebody to pay, for nothing that the site sells itself. */
export interface Bill {
  /** Names it, so that asking twice makes one. */
  readonly bill: string;
  readonly title: string;
  readonly amount: Sale["amount"];
  readonly buyer: { readonly name: string | null; readonly email: string | null };
  /** `null` if staff don't know it. */
  readonly language: string | null;
}

export const startBill = Effect.fnUntraced(function* ({
  bill,
  title,
  amount,
  buyer,
  language,
}: Bill) {
  return yield* startSale(
    { buyer: { ...buyer, place: null }, language, returnTo: "/", cameFrom: "/", metadata: {} },
    {
      title,
      tax: yield* siteTax,
      taxCode: null,
      amount,
      first: null,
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
  );
});

/** `language` is what code or staff said. */
type Started = Asked & Pick<InputOf<typeof payments, "start">, "language">;

const startSale = Effect.fnUntraced(function* (input: Started, sale: Sale) {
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
          ? yield* returnUrl(input.returnTo, { id: nothing.payment, goods: null })
          : yield* manageUrl(nothing.plan),
    };

  for (;;) {
    const opened = yield* open(input, sale, buyer);
    if (opened) return opened;
  }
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
const open = Effect.fnUntraced(function* (input: Started, sale: Sale, buyer: KnownBuyer) {
  const { payments, note } = yield* Books;
  const { extension, visitor } = yield* Call;
  const purchases = (sale.for || sale.bill !== null ? [null] : purchasersOf(buyer)).flatMap(
    (purchaser) => purchaseName(sale, purchaser, extension) ?? [],
  );
  // The names can have an address in them, and nobody reads them again.
  const names = yield* Effect.forEach(purchases, (name) => hash(name));
  const findKnown = knownPayments(names, sale, buyer);
  const known = yield* findKnown;
  const settled = known.find((payment) => answersAgain(payment, sale));
  const opened = known.find(({ state }) => state === "open") ?? null;
  const verifyCurrency = checkCurrency(sale, opened);
  // Reject a conflict before closing a checkout. Another bill can open while the bank answers.
  if (settled || opened) yield* verifyCurrency;
  if (settled) return { id: settled.id, url: yield* returnUrl(input.returnTo, settled) };

  // A record has one bill of a name, whoever pays. Starting it again takes it from nobody.
  const isOthers =
    opened !== null &&
    sale.for !== null &&
    visitor !== null &&
    !(yield* mayTakeOver(opened, buyer));
  const isSameBuyer =
    isOthers ||
    !buyer.emailIsGiven ||
    opened?.buyerEmail == null ||
    opened.buyerEmail.toLowerCase() === buyer.email?.toLowerCase();
  const kept = isSameBuyer ? opened : null;
  const accountId = yield* memberFor(sale, buyer);
  const spoken = yield* languageOfBuyer({
    said: input.language,
    known: kept,
    buyer,
    accountId: kept?.accountId ?? accountId,
    cameFrom: input.cameFrom,
  });
  const row = kept
    ? isOthers
      ? nextTerms(kept, kept, sale, nobodyNew(kept))
      : nextTerms(kept, { ...input, ...spoken }, sale, buyer)
    : newPayment(
        input,
        sale,
        { ...buyer, accountId },
        {
          purchase: names[0] ?? null,
          extension,
          createdAt: yield* Clock.currentTimeMillis,
          ...spoken,
        },
      );
  if (opened && (opened.terms !== row.terms || (yield* Call).files.length > 0)) {
    if ((yield* closePages(opened)) === "paid")
      return { id: opened.id, url: yield* returnUrl(input.returnTo, opened) };
  }
  const hold = yield* prepareHold(row, sale, kept);
  const save = transaction(
    Effect.gen(function* () {
      if (!isUnchanged(known, yield* findKnown)) return false;
      yield* verifyCurrency;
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
  yield* deliverForNothing(row.id);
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
const nobodyNew = ({ billing }: Payment): KnownBuyer => ({
  billing,
  accountId: null,
  guest: null,
  email: null,
  name: null,
  place: null,
  emailIsGiven: false,
  nameIsGiven: false,
});

/** Whether an open payment is theirs, or nobody's yet. The business can have sent it to their address. */
const mayTakeOver = Effect.fnUntraced(function* (payment: Payment, buyer: KnownBuyer) {
  const { accountId, guest, buyerEmail } = payment;
  if (accountId !== null || guest !== null) return isTheirs(payment, buyer);
  const isToThem =
    buyer.accountId !== null &&
    !buyer.emailIsGiven &&
    buyerEmail?.toLowerCase() === buyer.email?.toLowerCase();
  if (buyerEmail !== null && isToThem && (yield* Call).release.definition.accounts?.join === "app")
    return (yield* (yield* Accounts).findByEmail(buyerEmail, { proven: true })) === buyer.accountId;
  return buyerEmail === null || isToThem;
});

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

const readCurrency = rowsOf(Schema.Struct({ currency: Schema.String }));

/** Everything for one record is paid in one currency, so that it can be added up. */
const checkCurrency = Effect.fnUntraced(function* (sale: Sale, replacing: Payment | null) {
  if (!sale.for) return;
  const { sql } = yield* Books;
  const [other] = yield* readCurrency(sql`SELECT currency FROM payments
    WHERE state <> 'closed' AND id IS NOT ${replacing?.id ?? null}
      AND currency <> ${sale.amount.currency} AND ${moneyOf(sql, sale.for)} LIMIT 1`);
  if (other)
    return yield* invalid(
      `This record already has a payment in ${other.currency}, so it can't have one in ${sale.amount.currency}.`,
      "Use the same currency for everything that is paid for one record.",
    );
});
