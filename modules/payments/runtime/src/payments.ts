import {
  supportsPayment,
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
  Terms,
} from "@repo/payments-contract";
import type { SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  isPaid,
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

const tryExternal = <A>(operation: () => Promise<A>) =>
  Effect.orElseSucceed(Effect.tryPromise(operation), () => null);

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
    status: "expired" | "rejected",
    sessionId: string | null = null,
  ) {
    const freed = free(row);
    return freed ? yield* checkouts.close(row, status, sessionId, freed) : false;
  });

  const record = Effect.fnUntraced(function* (row: Checkout, session: PaymentSession) {
    if (!matches(row, session)) return null;
    const saved =
      session.status === "expired"
        ? yield* close(row, "expired", session.id)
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
      yield* close(row, "expired");
      return null;
    }
    const adapter = account(row);
    if (!adapter) return null;
    const request = paymentRequest(row);
    if (sessionId) {
      const session = yield* tryExternal(() =>
        closing ? adapter.expire(request, sessionId) : adapter.read(request, sessionId),
      );
      return session && (yield* record(row, session));
    }
    const session = yield* tryExternal(
      async () => (opening ? null : await adapter.find(request)) ?? adapter.start(request),
    );
    if (session?.status === "rejected") {
      yield* close(row, "rejected");
      return null;
    }
    return session && (yield* record(row, session));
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
    const adapter = account(row);
    if (!adapter) return unreachable;
    if (isPaid(row)) {
      if (!(yield* refunds.sync(row, row.paymentId))) return unreachable;
    } else {
      const found = yield* Effect.option(
        Effect.tryPromise(() => adapter.find(paymentRequest(row))),
      );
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

  /** Acts on what the provider says now. Returns false to have the provider send the notice again. */
  const receive = Effect.fnUntraced(function* (adapter: PaymentProvider, notice: PaymentNotice) {
    if ("paymentId" in notice) {
      const paid = yield* checkouts.byPayment(adapter, notice.paymentId);
      return isPaid(paid) ? yield* refunds.sync(paid, paid.paymentId) : false;
    }
    const row = yield* checkouts.find(notice.checkoutId);
    if (!row || account(row) !== adapter || (row.sessionId && row.sessionId !== notice.sessionId))
      return false;
    if (row.status === "paid") return true;
    const session = yield* tryExternal(() => adapter.read(paymentRequest(row), notice.sessionId));
    if (!session || !matches(row, session)) return false;
    if (row.status !== "pending" && session.status !== "paid") return true;
    return (yield* record(row, session)) !== null;
  });

  /** Asks the provider about an open checkout, or closes it if its time has run out. */
  const check = Effect.fnUntraced(function* (checkoutId: string) {
    const row = yield* checkouts.find(checkoutId);
    if (row) yield* refresh(row, "read");
  });

  return { attempt, resume, status, cancel, reconcile, receive, check };
}
