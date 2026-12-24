import type { D1PreparedStatement } from "@cloudflare/workers-types";
import {
  supportsPayment,
  type PaymentProvider,
  type PaymentSession,
} from "@pakshi/payment-service";
import {
  decodeInput,
  paymentRequest,
  purchase,
  sameTerms,
  type Attempt,
  type CheckoutInput,
  type CheckoutResult,
  type CheckoutStatus,
  type PaidCheckout,
  type PurchaseKey,
} from "@repo/checkout";
import { Clock, Effect, Option } from "effect";

import * as Checkouts from "./checkouts.js";
import * as Refunds from "./refunds.js";
import { staffPayments } from "./staff.js";

export type {
  CheckoutInput,
  CheckoutResult,
  CheckoutStatus,
  PaidCheckout,
  PurchaseKey,
} from "@repo/checkout";
export type { RefundInput, RefundResult, RefundedCheckout } from "./refunds.js";

export interface PaymentsOptions extends Refunds.Options {
  readonly provider: PaymentProvider;
  readonly previousProviders?: readonly PaymentProvider[];
  /** Apply the saved terms idempotently by checkoutId, including after a lost reply. */
  readonly fulfil: (purchase: PaidCheckout) => Effect.Effect<void, string>;
}

/** `missing` means this database has no such checkout. `unreachable` means the merchant did not answer. */
export type Reconciliation = CheckoutStatus | { readonly status: "missing" | "unreachable" };

export interface PaymentWebhook extends Checkouts.Account {
  readonly body: string;
  readonly headers: Parameters<PaymentProvider["verify"]>[1];
}

function matches(row: Checkouts.Checkout, session: PaymentSession) {
  if (!session.id || (row.sessionId !== null && session.id !== row.sessionId)) return false;
  if (
    session.checkoutId !== row.checkoutId ||
    session.amount !== row.terms.amount ||
    session.currency !== row.terms.currency
  )
    return false;
  if (session.status === "paid") return Boolean(session.paymentId);
  if (session.status !== "open") return true;
  const { action } = session;
  return (
    action.kind === row.terms.presentation &&
    (!("amount" in action) ||
      (action.amount === session.amount && action.currency === session.currency))
  );
}

const tryExternal = <A>(operation: () => Promise<A>) =>
  Effect.orElseSucceed(Effect.tryPromise(operation), () => null);

export function makePayments(options: PaymentsOptions) {
  return paymentRuntime(options).payments;
}
export type Payments = ReturnType<typeof makePayments>;

export function paymentRuntime({
  db,
  provider,
  previousProviders = [],
  fulfil,
  onRefund,
  review,
  release,
}: PaymentsOptions & {
  review?: Parameters<typeof staffPayments>[1];
  /** Statements that free what the checkout holds. They run straight after the write that closes it. */
  release?: (row: Attempt, now: number) => readonly D1PreparedStatement[];
}) {
  const checkouts = Checkouts.makeCheckouts(db);
  const providers = [provider, ...previousProviders];
  const account = (key: Checkouts.Account) =>
    providers.find((item) => item.provider === key.provider && item.merchant === key.merchant);
  const refunds = Refunds.makeRefunds({ db, onRefund }, checkouts.find, account);

  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch(
          [Checkouts.table, Checkouts.due, Checkouts.renewals, Refunds.table, Refunds.due].map(
            (sql) => db.prepare(sql),
          ),
        ),
      ),
    );

  const describe = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    session: PaymentSession | null = null,
  ): Effect.fn.Return<CheckoutStatus> {
    const { checkoutId } = row;
    if (row.status === "paid") {
      return {
        checkoutId,
        status: "paid",
        fulfilment: row.fulfilledAt === null ? "pending" : "fulfilled",
        refunded: yield* Effect.promise(() => refunds.total(checkoutId)),
      };
    }
    if (row.status === "pending" && session?.status === "open" && session.id === row.sessionId)
      return { checkoutId, status: "ready", action: session.action };
    return { checkoutId, status: row.status };
  });

  const close = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    status: "expired" | "rejected",
    sessionId: string | null = null,
  ) {
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.promise(() =>
      checkouts.close(row, status, sessionId, release?.(row, now) ?? []),
    );
  });

  const record = Effect.fnUntraced(function* (row: Checkouts.Checkout, session: PaymentSession) {
    if (!matches(row, session)) return null;
    const saved =
      session.status === "expired"
        ? yield* close(row, "expired", session.id)
        : yield* Effect.promise(() => checkouts.accept(row, session));
    return saved ? session : null;
  });

  const contact = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    { opening, closing }: { opening: boolean; closing: boolean },
  ): Effect.fn.Return<PaymentSession | null> {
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

  const refresh = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    purpose: "open" | "read" | "cancel",
  ): Effect.fn.Return<CheckoutStatus> {
    if (row.status !== "pending") return yield* describe(row);
    const { checkoutId } = row;
    const opening = purpose === "open";
    const now = yield* Clock.currentTimeMillis;
    const claimed = opening ? row : yield* Effect.promise(() => checkouts.claim(checkoutId, now));
    let session: PaymentSession | null = null;
    if (claimed) {
      const { createdAt, expiresAt } = claimed;
      session = yield* contact(claimed, {
        opening,
        closing: purpose === "cancel" || now >= expiresAt,
      });
      const next = Checkouts.nextCheck(createdAt, now);
      yield* Effect.promise(() =>
        checkouts.release(claimed, now < expiresAt ? Math.min(next, expiresAt) : next),
      );
    }
    const current = yield* Effect.promise(() => checkouts.find(checkoutId));
    return yield* describe(current ?? row, session);
  });

  const attempt = Effect.fnUntraced(function* (
    { buyer, idempotencyKey, ...terms }: CheckoutInput,
    openedAt?: number,
  ): Effect.fn.Return<Attempt | null> {
    if (terms.amount > 0 && !supportsPayment(provider.capabilities, terms)) return null;
    const createdAt = openedAt ?? (yield* Clock.currentTimeMillis);
    return {
      buyer,
      idempotencyKey,
      terms,
      checkoutId: crypto.randomUUID(),
      createdAt,
      expiresAt: createdAt + Checkouts.sessionMillis,
      provider: provider.provider,
      merchant: provider.merchant,
    };
  });

  /** Only the request that inserted the checkout opens it. Any other waits for its lease. */
  const resume = (row: Checkouts.Checkout, fresh: Attempt | null) =>
    refresh(row, row.checkoutId === fresh?.checkoutId ? "open" : "read");

  const start = Effect.fnUntraced(function* (
    input: CheckoutInput,
  ): Effect.fn.Return<CheckoutResult> {
    const decoded = decodeInput(input);
    if (Option.isNone(decoded)) return { status: "invalid" };
    const { buyer, idempotencyKey, ...terms } = decoded.value;
    let row = yield* Effect.promise(() => checkouts.byKey({ buyer, idempotencyKey }));
    let fresh: Attempt | null = null;
    if (!row) {
      const original = yield* attempt(decoded.value);
      if (!original) return { status: "unsupported" };
      fresh = original;
      row = yield* Effect.promise(() => checkouts.insert(original));
    }
    if (!row || !sameTerms(terms, row.terms)) return { status: "conflict" };
    return yield* resume(row, fresh);
  });

  const status = Effect.fnUntraced(function* ({
    checkoutId,
    buyer,
  }: Pick<Attempt, "checkoutId" | "buyer">) {
    const row = yield* Effect.promise(() => checkouts.find(checkoutId));
    return row?.buyer === buyer ? yield* refresh(row, "read") : null;
  });

  const recover = Effect.fnUntraced(function* (scope: PurchaseKey) {
    const row = yield* Effect.promise(() => checkouts.byKey(scope));
    return row && (yield* refresh(row, "read"));
  });

  const cancel = Effect.fnUntraced(function* (scope: PurchaseKey) {
    const row = yield* Effect.promise(() => checkouts.byKey(scope));
    return row && (yield* refresh(row, "cancel"));
  });

  /** After a restore, compare one saved checkout with the session the merchant has for its ID. */
  const reconcile = Effect.fnUntraced(function* ({
    checkoutId,
  }: Pick<Attempt, "checkoutId">): Effect.fn.Return<Reconciliation> {
    const row = yield* Effect.promise(() => checkouts.find(checkoutId));
    if (!row) return { status: "missing" };
    const adapter = account(row);
    if (!adapter) return { status: "unreachable" };
    if (row.status === "paid")
      return (yield* refunds.sync(row, row.paymentId))
        ? yield* describe(row)
        : { status: "unreachable" };
    const found = yield* Effect.option(Effect.tryPromise(() => adapter.find(paymentRequest(row))));
    if (Option.isNone(found)) return { status: "unreachable" };
    const session = found.value;
    if (session?.status === "paid" && matches(row, session)) {
      // Any drain can fulfil a paid checkout, so its refunds are saved first.
      if (!(yield* refunds.sync(row, session.paymentId))) return { status: "unreachable" };
    }
    if (session) yield* record(row, session);
    const current = yield* Effect.promise(() => checkouts.find(checkoutId));
    return yield* describe(current ?? row);
  });

  const webhook = Effect.fnUntraced(function* (event: PaymentWebhook) {
    const adapter = account(event);
    if (!adapter) return false;
    const notice = yield* tryExternal(() => adapter.verify(event.body, event.headers));
    if (!notice) return false;
    if ("paymentId" in notice) {
      const paid = yield* Effect.promise(() => checkouts.byPayment(adapter, notice.paymentId));
      return paid?.status === "paid" ? yield* refunds.sync(paid, paid.paymentId) : false;
    }
    const row = yield* Effect.promise(() => checkouts.find(notice.checkoutId));
    if (!row || account(row) !== adapter || (row.sessionId && row.sessionId !== notice.sessionId))
      return false;
    if (row.status === "paid") return true;
    const session = yield* tryExternal(() => adapter.read(paymentRequest(row), notice.sessionId));
    if (!session || !matches(row, session)) return false;
    if (row.status !== "pending" && session.status !== "paid") return true;
    return (yield* record(row, session)) !== null;
  });

  const drain = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    const pending = yield* Effect.promise(() => checkouts.pending(now));
    yield* Effect.forEach(pending, (row) => refresh(row, "read"), {
      concurrency: 5,
      discard: true,
    });
    for (let i = 0; i < 10; i++) {
      const row = yield* Effect.promise(() => checkouts.claimPaid(now));
      if (!row) break;
      const delivered = yield* Effect.isSuccess(fulfil(purchase(row, row.paymentId)));
      if (delivered) yield* Effect.promise(() => checkouts.fulfilled(row, now));
      else yield* Effect.promise(() => checkouts.release(row, now + Checkouts.leaseMillis));
    }
    yield* refunds.drain(now);
  });

  return {
    payments: {
      initialize,
      start,
      status,
      webhook,
      drain,
      recover,
      cancel,
      reconcile,
      refund: refunds.refund,
      staff: staffPayments(db, review),
    },
    checkouts,
    attempt,
    resume,
  };
}
