import {
  supportsPayment,
  type EncryptedNotice,
  type PaymentNotice,
  type PaymentProvider,
  type PaymentSession,
} from "@pakshi/payment-service";
import type { Statement } from "@pakshi/runtime";
import type {
  Attempt,
  CheckoutStatus,
  PurchaseKey,
  Reconciliation,
  SettleInput,
  SettleResult,
  Terms,
} from "@repo/payments-contract";
import type { SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  isPaid,
  isSilent,
  nextCheck,
  paymentRequest,
  sessionMillis,
  type Account,
  type Checkout,
  type Checkouts,
} from "./checkouts.js";
import type { openRefunds } from "./refunds.js";

export interface PaymentsOptions {
  /** Takes new payments. */
  readonly provider: PaymentProvider;
  readonly account: (key: Account) => PaymentProvider | undefined;
  readonly checkouts: Checkouts;
  readonly refunds: ReturnType<typeof openRefunds>;
  /** Null keeps the checkout open, because nothing here can free its goods. */
  readonly free: (
    row: Checkout,
  ) => ((closed: SQL) => Effect.Effect<readonly Statement[], Error>) | null;
}

function matches(row: Checkout, session: PaymentSession) {
  if (!session.id || (row.sessionId !== null && session.id !== row.sessionId)) return false;
  const { quote, presentation } = row.terms;
  if (
    session.checkoutId !== row.checkoutId ||
    session.amount !== quote.amount ||
    session.currency !== quote.currency
  )
    return false;
  if (session.status === "paid") return Boolean(session.paymentId);
  if (session.status !== "open") return true;
  const { action } = session;
  return (
    action.kind === presentation &&
    (!("amount" in action) ||
      (action.amount === session.amount && action.currency === session.currency))
  );
}

/** Runs saved checkouts against the merchant. Checkout decides what each one sells. */
export function openPayments({ provider, account, checkouts, refunds, free }: PaymentsOptions) {
  const describe = Effect.fnUntraced(function* (
    row: Checkout,
    session: PaymentSession | null = null,
  ) {
    const { checkoutId } = row;
    if (row.status === "paid")
      return {
        checkoutId,
        status: "paid",
        fulfilment: (yield* checkouts.delivered(checkoutId)) ? "fulfilled" : "pending",
        refunded: row.refunded ?? 0,
      } satisfies CheckoutStatus;
    if (row.status === "pending" && session?.status === "open" && session.id === row.sessionId)
      return { checkoutId, status: "ready", action: session.action } satisfies CheckoutStatus;
    return { checkoutId, status: row.status } satisfies CheckoutStatus;
  });

  const close = Effect.fnUntraced(function* (
    row: Checkout,
    outcome: Parameters<Checkouts["close"]>[1],
  ) {
    const freed = free(row);
    return freed ? yield* checkouts.close(row, outcome, freed) : false;
  });

  /** None if the provider did not answer, or if the site has disconnected the account. */
  const ask = Effect.fnUntraced(function* <A>(
    row: Checkout,
    request: (adapter: PaymentProvider) => Promise<A>,
  ) {
    const adapter = account(row);
    const answer = adapter
      ? yield* Effect.option(Effect.tryPromise(() => request(adapter)))
      : Option.none<A>();
    yield* checkouts.heard(row, Option.isSome(answer));
    return answer;
  });

  const record = Effect.fnUntraced(function* (row: Checkout, session: PaymentSession) {
    if (!matches(row, session)) return null;
    const saved =
      session.status === "expired"
        ? yield* close(row, {
            status: "expired",
            sessionId: session.id,
            lateUntil: session.lateUntil,
          })
        : yield* checkouts.accept(row, session);
    return saved ? session : null;
  });

  const contact = Effect.fnUntraced(function* (
    row: Checkout,
    { opening, closing }: { opening: boolean; closing: boolean },
  ) {
    const { sessionId } = row;
    if (closing && !sessionId) {
      // The buyer never received this session, so nobody can pay it.
      yield* close(row, { status: "expired" });
      return null;
    }
    const request = paymentRequest(row);
    const answer = yield* ask(row, async (adapter) => {
      if (sessionId)
        return closing ? adapter.expire(request, sessionId) : adapter.read(request, sessionId);
      return (opening ? null : await adapter.find(request)) ?? adapter.start(request);
    });
    if (Option.isNone(answer)) return null;
    const session = answer.value;
    if (session.status === "rejected") {
      yield* close(row, { status: "rejected" });
      return null;
    }
    return yield* record(row, session);
  });

  const refresh = Effect.fnUntraced(function* (row: Checkout, purpose: "open" | "read" | "cancel") {
    if (row.status !== "pending") return yield* describe(row);
    const { checkoutId } = row;
    const opening = purpose === "open";
    const now = yield* Clock.currentTimeMillis;
    const claimed = opening ? row : yield* checkouts.claim(checkoutId, now);
    const session =
      claimed &&
      (yield* contact(claimed, {
        opening,
        closing: purpose === "cancel" || now >= claimed.expiresAt,
      }));
    const current = (yield* checkouts.find(checkoutId)) ?? row;
    if (claimed && current.status === "pending") {
      const { createdAt, expiresAt } = claimed;
      const next = nextCheck(createdAt, now);
      yield* checkouts.release(claimed, now < expiresAt ? Math.min(next, expiresAt) : next);
    }
    return yield* describe(current, session);
  });

  const attempt = (key: PurchaseKey, terms: Terms, createdAt: number): Attempt | null =>
    terms.quote.amount > 0 &&
    !supportsPayment(provider.capabilities, {
      currency: terms.quote.currency,
      presentation: terms.presentation,
    })
      ? null
      : {
          checkoutId: crypto.randomUUID(),
          ...key,
          provider: provider.provider,
          merchant: provider.merchant,
          createdAt,
          expiresAt: createdAt + sessionMillis,
          terms,
        };

  /** Only the request that inserted the checkout opens it. Any other waits for its lease. */
  const resume = (row: Checkout, fresh: Attempt | null) =>
    refresh(row, row.checkoutId === fresh?.checkoutId ? "open" : "read");

  const status = Effect.fnUntraced(function* ({
    checkoutId,
    buyer,
  }: Pick<Attempt, "checkoutId" | "buyer">) {
    const row = yield* checkouts.find(checkoutId);
    return row?.buyer === buyer ? yield* refresh(row, "read") : null;
  });

  const cancel = (row: Checkout) => refresh(row, "cancel");

  /** After a restore, compare one saved checkout with the session the merchant has for its ID. */
  const reconcile = Effect.fnUntraced(function* (checkoutId: string) {
    const row = yield* checkouts.find(checkoutId);
    if (!row) return { status: "missing" } satisfies Reconciliation;
    const unreachable = { status: "unreachable" } satisfies Reconciliation;
    if (isPaid(row)) {
      if (!(yield* refunds.sync(row, row.paymentId))) return unreachable;
    } else {
      const found = yield* ask(row, (adapter) => adapter.find(paymentRequest(row)));
      if (Option.isNone(found)) return unreachable;
      const session = found.value;
      if (session?.status === "paid" && matches(row, session)) {
        // A delivery can follow as soon as the payment is saved, so its refunds go first.
        if (!(yield* refunds.sync(row, session.paymentId))) return unreachable;
      }
      if (session) yield* record(row, session);
    }
    return yield* describe((yield* checkouts.find(checkoutId)) ?? row);
  });

  /** Acts on what the provider says now. Returns false if it must be asked again. */
  const receive = Effect.fnUntraced(function* (adapter: PaymentProvider, notice: PaymentNotice) {
    if ("paymentId" in notice) {
      const paid = yield* checkouts.byPayment(adapter, notice.paymentId);
      return isPaid(paid) ? yield* refunds.sync(paid, paid.paymentId) : true;
    }
    const { checkoutId, sessionId } = notice;
    const row = yield* checkoutId
      ? checkouts.find(checkoutId)
      : checkouts.bySession(adapter, sessionId);
    // The merchant can take payments for others too, and tells Pakshi about all of them.
    if (!row || account(row) !== adapter || (row.sessionId && row.sessionId !== sessionId))
      return true;
    if (row.status === "paid") return true;
    const answer = yield* ask(row, (adapter) => adapter.read(paymentRequest(row), sessionId));
    if (Option.isNone(answer)) return false;
    const session = answer.value;
    // The checkout's own checks deal with anything but a payment.
    return (yield* record(row, session)) !== null || session.status !== "paid";
  });

  const readNotice = Effect.fnUntraced(function* (
    key: Account,
    notice: PaymentNotice | EncryptedNotice,
  ) {
    const adapter = account(key);
    if (!adapter) return;
    let readable: PaymentNotice | null = null;
    if ("encrypted" in notice) {
      const { encrypted } = notice;
      const answer = yield* Effect.option(
        Effect.tryPromise(async () => adapter.decrypt?.(encrypted)),
      );
      readable = Option.getOrNull(answer) ?? null;
      // Anyone can send one, so a repeat would only cost more. The checks find a real payment.
      if (!readable) console.error(`A notice to ${adapter.provider} could not be decrypted.`);
    } else readable = notice;
    if (readable && !(yield* receive(adapter, readable)))
      return yield* Effect.fail(
        new Error("The provider did not answer, or its answer does not match the checkout."),
      );
  });

  /** The provider can still take money for an expired checkout, and its notice can get lost. */
  const checkLate = Effect.fnUntraced(function* (
    row: Checkout,
    sessionId: string,
    lateUntil: number,
  ) {
    const answer = yield* ask(row, (adapter) => adapter.read(paymentRequest(row), sessionId));
    if (
      Option.isSome(answer) &&
      answer.value.status === "paid" &&
      (yield* record(row, answer.value))
    )
      return;
    yield* checkouts.planLate(row, lateUntil);
  });

  /** Asks the provider about an open checkout, closes it, or looks for a late payment. */
  const check = Effect.fnUntraced(function* (checkoutId: string) {
    const row = yield* checkouts.find(checkoutId);
    if (!row) return;
    const { status, sessionId, lateUntil } = row;
    if (status === "expired" && sessionId && lateUntil) yield* checkLate(row, sessionId, lateUntil);
    else yield* refresh(row, "read");
  });

  /** Saves what staff saw in the provider's dashboard, once the provider has been silent for a day. */
  const settle = Effect.fnUntraced(function* (input: SettleInput, by: string) {
    const { checkoutId } = input;
    // The provider may answer again by now, and its own word comes first.
    yield* check(checkoutId);
    yield* refunds.check(checkoutId);
    const row = yield* checkouts.find(checkoutId);
    if (!row) return { status: "conflict" } satisfies SettleResult;
    if (!isSilent(row, yield* Clock.currentTimeMillis))
      return { status: "early" } satisfies SettleResult;
    const settled =
      input.outcome === "unpaid"
        ? row.status === "pending" &&
          (yield* close(row, { status: "expired", sessionId: row.sessionId, settledBy: by }))
        : yield* refunds.settle(checkoutId, input.reference, input.outcome, by);
    return { status: settled ? "settled" : "conflict" } satisfies SettleResult;
  });

  return { attempt, resume, status, cancel, reconcile, receive, readNotice, check, settle };
}
