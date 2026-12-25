import { Access } from "@repo/access";
import { Records, refusalOf } from "@repo/data";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { again, Books } from "../books/books.ts";
import { newSecret } from "../books/names.ts";
import { plansOf } from "../books/plans.ts";
import { recordFor, type Payment } from "../books/rows.ts";
import type { PaymentsInput } from "../contract/index.ts";
import { moneyText } from "../money-text.ts";
import type { Amount } from "../provider/index.ts";
import { providerNameFor, Providers } from "../providers.ts";
import { opensOf } from "../rules/opens.ts";
import { decide } from "../rules/plans.ts";
import { nothingToPay, purchaseName, type Sale } from "../rules/purchase.ts";
import { deliver } from "../settling/arrive.ts";
import { close, holderOf } from "../settling/settle.ts";
import { payUrl, returnUrl } from "./addresses.ts";
import { purchasersOf, readBuyer, type KnownBuyer } from "./buyer.ts";
import { invalid, readSale } from "./sale.ts";

/** Longer than a page at a provider stays open, so that a place never goes while somebody pays. */
export const holdFor = 40 * 60_000;

/**
 * Finds or makes the payment for a purchase, and says where the visitor goes. It asks no provider
 * unless the terms change while somebody is on a provider's page.
 */
export const start = Effect.fn("payments.start")(function* (
  input: PaymentsInput<"payments.start">,
) {
  const provider = yield* providerNameFor(input.amount.$money[1]);
  const sale = yield* readSale(input);
  yield* checkLeast(provider, sale.amount);
  const buyer = yield* readBuyer(sale, input.buyer);
  if (sale.creates.length && sale.amount.minor === 0 && buyer.email === null)
    return yield* invalid(
      "A sale that creates something for nothing needs an email.",
      "Pass buyer: { email }.",
    );
  const nothing = yield* hasNothingToPay(sale, buyer);
  if (nothing !== null)
    return { id: nothing.payment, url: yield* returnUrl(input.returnTo, nothing.payment) };

  return yield* again(open(input, sale, buyer)).pipe(
    Effect.catchTag("RuleBroken", (error) => {
      const refusal = refusalOf(error);
      return refusal ? Effect.fail(refusal) : Effect.die(error);
    }),
  );
});

/** Nobody could pay less than a provider charges, so the site hears of it at once. */
const checkLeast = Effect.fnUntraced(function* (name: string, amount: Amount) {
  // Without its keys nobody can pay at all, and the payment page says so.
  const provider = yield* Effect.option((yield* Providers).get(name));
  if (provider._tag === "None" || amount.minor === 0) return;
  const least = provider.value.least(amount.currency);
  if (amount.minor < least)
    return yield* invalid(
      `${provider.value.name} charges no less than ${moneyText({ ...amount, minor: least }, "en")}.`,
    );
});

/** They own what it opens, or have the same plan already. */
const hasNothingToPay = Effect.fnUntraced(function* (sale: Sale, buyer: KnownBuyer) {
  const access = yield* Access;
  const { accountId } = buyer;
  const owns = accountId === null ? {} : opensOf(yield* access.forGood(accountId));
  if (nothingToPay(sale, owns) === "owned") return { payment: crypto.randomUUID() };
  if (sale.every === null) return null;
  const books = yield* Books;
  const { plans, subscriptions } = yield* plansOf(books, buyer, sale.for);
  const decision = decide(
    {
      opens: sale.opens,
      record: sale.for,
      amount: sale.amount.minor,
      currency: sale.amount.currency,
      every: sale.every,
      buyer,
      creates: sale.creates.length > 0,
    },
    plans,
    { now: books.now, timeZone: books.timeZone, owns, least: 0 },
  );
  if (decision.kind === "owned" && !decision.stops.length) return { payment: crypto.randomUUID() };
  if (decision.kind !== "same") return null;
  const one = subscriptions.get(decision.plan);
  return { payment: one?.lastPayment ?? one?.nextPayment ?? crypto.randomUUID() };
});

const open = Effect.fnUntraced(function* (
  input: PaymentsInput<"payments.start">,
  sale: Sale,
  buyer: KnownBuyer,
) {
  const books = yield* Books;
  const { extension } = yield* Call;
  yield* checkCurrency(books, sale);
  const names = (sale.for ? [null] : purchasersOf(buyer)).flatMap(
    (purchaser) => purchaseName(sale, purchaser, extension) ?? [],
  );
  const known = names.length
    ? yield* books.payments(books.sql`${books.sql.in("purchase", names)}
        AND state IN ('open', 'processing', 'agreed', 'paid')`)
    : [];
  const isGift = !sale.for && !sale.creates.length && !sale.opens;
  const settled = known.find(({ state, amount, refunded, credit }) =>
    // A bill has one name for good, unless all of its money went back.
    state === "paid"
      ? sale.for !== null && sale.every === null && (refunded < amount || amount + credit === 0)
      : state !== "open" && !isGift,
  );
  if (settled) return { id: settled.id, url: yield* returnUrl(input.returnTo, settled.id) };

  const found = known.find(({ state }) => state === "open") ?? null;
  const isSameBuyer =
    !buyer.emailIsGiven ||
    found?.buyerEmail == null ||
    found.buyerEmail.toLowerCase() === buyer.email?.toLowerCase();
  const kept = found && isSameBuyer ? found : null;
  if (found) {
    const isChanged = !isSameBuyer || !hasSameTerms(found, sale) || (yield* Call).files.length > 0;
    if (isChanged && (yield* closePages(found)))
      return { id: found.id, url: yield* returnUrl(input.returnTo, found.id) };
  }

  const fresh = found ? yield* Books : books;
  const latest = kept ? yield* fresh.payment(kept.id) : null;
  const row = latest
    ? nextTerms(latest, input, sale, buyer)
    : newPayment(input, sale, buyer, {
        purchase: names[0] ?? null,
        extension,
        createdAt: fresh.now,
        // The page knows better which language its buyer reads.
        language: (yield* Call).release.definition.languages[0],
      });
  const statements: Statement<object>[] = [];
  if (found && !latest)
    statements.push(
      fresh.unchanged("payments", found),
      fresh.update("payments", found.id, { state: "closed", closedBecause: "other_buyer" }),
    );
  if (latest) {
    const { id, version: _, ...changes } = row;
    statements.push(fresh.unchanged("payments", latest), fresh.update("payments", id, changes));
  } else statements.push(fresh.insert("payments", row));
  statements.push(...(yield* hold(row, sale, latest, fresh.now)));
  if (!latest)
    statements.push(fresh.tell({ payment: row.id }, `Somebody wants to buy "${row.title}".`));

  yield* fresh.batch(statements).pipe(
    Effect.catchTag("RuleBroken", (error) =>
      // Another payment of theirs may have the place, and that one never stops them.
      refusalOf(error) === undefined
        ? Effect.fail(error)
        : Effect.flatMap(releaseOthers(row, buyer), (released) =>
            released ? fresh.batch(statements) : Effect.fail(error),
          ),
    ),
  );
  if (row.price > 0) return { id: row.id, url: yield* payUrl(row) };
  yield* saveForNothing(row.id);
  return { id: row.id, url: yield* returnUrl(input.returnTo, row.id) };
});

/** Records are saved at once, and `payment.paid` is sent. */
const saveForNothing = Effect.fnUntraced(function* (id: string) {
  const books = yield* Books;
  const payment = yield* books.payment(id);
  if (!payment) return;
  const statements = yield* deliver(books, payment, null, null).pipe(
    Effect.catchTag("NotAsAgreed", ({ why }) => Effect.fail(invalid(`It wasn't saved: ${why}.`))),
  );
  yield* books.batch(statements);
});

/** Everything for one record is paid in one currency, so that it can be added up. */
const checkCurrency = Effect.fnUntraced(function* ({ sql }: Books, sale: Sale) {
  if (!sale.for) return;
  const { collection, id } = sale.for;
  const [other] = yield* sql<{ currency: string }>`SELECT currency FROM payments
    WHERE state IN ('processing', 'paid') AND currency <> ${sale.amount.currency}
      AND ((for_collection = ${collection} AND for_id = ${id})
        OR id IN (SELECT payment_id FROM payments_created
          WHERE collection = ${collection} AND record_id = ${id})) LIMIT 1`;
  if (other)
    return yield* invalid(
      `This record was paid in ${other.currency}, so it can't have a payment in ${sale.amount.currency}.`,
      "Use the same currency for everything that is paid for one record.",
    );
});

const hasSameTerms = (payment: Payment, { title, amount, opens, until, every }: Sale) =>
  payment.title === title &&
  payment.price === amount.minor &&
  payment.currency === amount.currency &&
  payment.every === every &&
  payment.opensUntil === until &&
  JSON.stringify(payment.opens) === JSON.stringify(opens);

/**
 * Closes the pages of providers that are open for a payment, before its terms change. `true` if the
 * buyer was faster, so that the payment counts as it was.
 */
const closePages = Effect.fnUntraced(function* ({ id }: Payment) {
  const books = yield* Books;
  const attempts = yield* books.attempts(
    books.sql`payment_id = ${id} AND look_at IS NOT NULL AND state <> 'late'`,
  );
  let isPaid = false;
  for (const attempt of attempts) {
    const outcome = yield* (yield* Providers).get(attempt.provider).pipe(
      Effect.flatMap((provider) => close(books, provider, attempt)),
      Effect.catchTag("ProviderUnclear", () => Effect.succeed("unknown" as const)),
    );
    isPaid ||= outcome === "paid" || outcome === "processing";
  }
  return isPaid;
});

const nextTerms = (
  known: Payment,
  { returnTo, cameFrom, metadata }: PaymentsInput<"payments.start">,
  sale: Sale,
  buyer: KnownBuyer,
): Payment => ({
  ...known,
  title: sale.title,
  price: sale.amount.minor,
  amount: sale.amount.minor,
  currency: sale.amount.currency,
  terms: hasSameTerms(known, sale) ? known.terms : known.terms + 1,
  opens: sale.opens,
  opensUntil: sale.until,
  deal: null,
  buyerName: buyer.name ?? known.buyerName,
  buyerEmail: (buyer.emailIsGiven ? null : known.buyerEmail) ?? buyer.email,
  accountId: buyer.accountId ?? known.accountId,
  guest: known.guest ?? buyer.guest,
  metadata,
  returnTo,
  cameFrom,
});

const newPayment = (
  { returnTo, cameFrom, metadata }: PaymentsInput<"payments.start">,
  sale: Sale,
  buyer: KnownBuyer,
  more: Pick<Payment, "purchase" | "extension" | "createdAt" | "language">,
): Payment => ({
  ...more,
  id: crypto.randomUUID(),
  secret: newSecret(),
  title: sale.title,
  price: sale.amount.minor,
  amount: sale.amount.minor,
  currency: sale.amount.currency,
  credit: 0,
  terms: 0,
  refunded: 0,
  creates: sale.creates.map(({ collection, id }) => ({ collection, id })),
  heldUntil: null,
  opens: sale.opens,
  opensUntil: sale.until,
  every: sale.every,
  forCollection: sale.for?.collection ?? null,
  forId: sale.for?.id ?? null,
  once: sale.once,
  buyerName: buyer.name,
  buyerEmail: buyer.email,
  accountId: buyer.accountId,
  guest: buyer.guest,
  metadata,
  returnTo,
  cameFrom,
  state: "open",
  failedAt: null,
  closedBecause: null,
  subscriptionId: null,
  renewal: false,
  deal: null,
  paidBy: null,
  paidAt: null,
  version: 0,
});

/** Keeps the places of what it creates while they pay. */
const hold = Effect.fnUntraced(function* (
  payment: Payment,
  sale: Sale,
  known: Payment | null,
  now: number,
) {
  if (!sale.creates.length) return [];
  const { sql } = yield* Books;
  const records = yield* Records;
  const until = new Date(now + holdFor);
  const by = holderOf(payment);
  const held = sql<object>`UPDATE payments SET held_until = ${until.getTime()}
    WHERE id = ${payment.id}`;
  if (known && (yield* Call).files.length === 0)
    return [held, ...(yield* records.keep(known.creates, { until, by }))];
  const collections = (yield* Call).release.definition.collections;
  const made = sale.creates.map((record, index) => ({
    ...record,
    id: payment.creates[index]?.id ?? record.id,
    accountId: collections[record.collection]?.owned ? payment.accountId : null,
    paymentId: payment.id,
  }));
  return [held, ...(yield* records.hold(made, { until, by }))];
});

/** Closes other payments of this buyer that hold places in the same collections. */
const releaseOthers = Effect.fnUntraced(function* (payment: Payment, buyer: KnownBuyer) {
  const books = yield* Books;
  const { sql, batch, unchanged, update } = books;
  const records = yield* Records;
  const { accountId, guest } = buyer;
  const others = (yield* books.payments(sql`state = 'open' AND id <> ${payment.id}
    AND (account_id = ${accountId} OR guest = ${guest}) AND held_until > ${books.now}`)).filter(
    ({ creates }) =>
      creates.some(({ collection }) =>
        payment.creates.some((record) => record.collection === collection),
      ),
  );
  for (const other of others) {
    if (yield* closePages(other)) continue;
    const latest = yield* books.payment(other.id);
    if (latest?.state !== "open") continue;
    yield* batch([
      unchanged("payments", latest),
      update("payments", other.id, {
        state: "closed",
        closedBecause: "started_another",
        heldUntil: null,
      }),
      ...(yield* records.release(other.creates)),
    ]);
  }
  return others.length > 0;
});

/** For the page, which shows the same thing that the site started. */
export const saleOf = (payment: Payment): Omit<Sale, "creates"> & Pick<Payment, "creates"> => ({
  title: payment.title,
  amount: { minor: payment.price, currency: payment.currency },
  creates: payment.creates,
  opens: payment.opens,
  until: payment.opensUntil,
  every: payment.every,
  for: recordFor(payment),
  once: payment.once,
});
