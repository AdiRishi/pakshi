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
import { initializeWithConstraintChange } from "@repo/d1";
import { Clock, Effect, Option } from "effect";

import type { cartRecovery } from "./carts.js";
import * as Checkouts from "./checkouts.js";
import * as Recovery from "./recovery.js";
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

type Account = Pick<PaymentProvider, "provider" | "merchant">;
export interface PaymentWebhook extends Account {
  readonly body: string;
  readonly headers: Parameters<PaymentProvider["verify"]>[1];
}

function matches(row: Checkouts.Checkout, session: PaymentSession, sessionId: string | null) {
  if (!session.id || (sessionId !== null && session.id !== sessionId)) return false;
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
  attempts,
  provider,
  previousProviders = [],
  fulfil,
  onRefund,
  carts,
  review,
}: PaymentsOptions & {
  review?: Parameters<typeof staffPayments>[1];
  carts?: ReturnType<typeof cartRecovery>;
}) {
  const checkouts = Checkouts.makeCheckouts(db, attempts);
  const providers = [provider, ...previousProviders];
  const account = (key: Account) =>
    providers.find((item) => item.provider === key.provider && item.merchant === key.merchant);
  const refunds = Refunds.makeRefunds(
    { db, attempts, onRefund },
    checkouts.find,
    account,
    carts?.prepare,
  );

  const initialize = () =>
    Effect.promise(() =>
      initializeWithConstraintChange(db, {
        statements: [
          Checkouts.table,
          Checkouts.due,
          Checkouts.renewals,
          Refunds.table,
          Refunds.due,
        ],
        table: "payments_refunds",
        previousConstraint: "CHECK (amount > 0)",
        nextConstraint: "CHECK (amount >= 0)",
      }),
    );

  const observe = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    adapter: PaymentProvider,
    operation: "start" | "recover" | { sessionId: string },
  ): Effect.fn.Return<PaymentSession | null> {
    const method =
      operation === "recover"
        ? yield* tryExternal(() => Recovery.recoveryMethod(attempts, row))
        : operation;
    if (!method) return null;
    const request = paymentRequest(row);
    const reading = method !== "start" && method !== "recover";
    const id = reading ? method.sessionId : row.sessionId;
    const session = yield* tryExternal(() =>
      reading ? adapter.read(request, method.sessionId) : adapter[method](request),
    );
    if (!session || !matches(row, session, id)) return null;
    let verified = session;
    if (!reading && (session.status === "paid" || session.status === "expired")) {
      const current = yield* tryExternal(() => adapter.read(request, session.id));
      verified =
        current &&
        (session.status === "paid"
          ? current.status === "paid" && current.paymentId === session.paymentId
          : current.status === "expired") &&
        matches(row, current, session.id)
          ? current
          : { ...session, status: "pending" };
    }
    const saved = yield* tryExternal(() => Recovery.remember(attempts, row, verified));
    if (!saved) return null;
    if (verified.status === "paid") yield* Effect.promise(() => refunds.restore(row));
    if (!(yield* Effect.promise(() => checkouts.accept(row, verified)))) return null;
    if (verified.status === "expired" && carts) yield* carts.release(row);
    return verified;
  });

  const refresh = Effect.fnUntraced(function* (
    row: Checkouts.Checkout,
    source: "start" | "status" | "drain",
  ): Effect.fn.Return<CheckoutStatus> {
    const { checkoutId } = row;
    if (row.status === "paid") {
      yield* Effect.promise(() => refunds.restore(row));
      if (carts && row.fulfilledAt === null) yield* carts.prepare(row);
    }
    const adapter = account(row);
    let session: PaymentSession | null = null;
    if (row.status === "pending" || (row.status === "creating" && source !== "status")) {
      const now = yield* Clock.currentTimeMillis;
      const claimed = yield* Effect.promise(() => checkouts.claim(checkoutId, now));
      if (claimed) {
        let dueAt = source === "drain" ? now + Checkouts.leaseMillis : now;
        if (claimed.status === "creating") {
          const cart = carts && (yield* carts.capture(claimed));
          const operation =
            cart !== null &&
            (adapter || claimed.terms.amount === 0) &&
            (yield* tryExternal(() => Recovery.preserve(attempts, claimed, cart)));
          if (operation && (yield* Effect.promise(() => checkouts.begin(claimed)))) {
            if (claimed.terms.amount === 0) dueAt = now;
            else if (adapter) session = yield* observe(claimed, adapter, operation);
          }
        } else {
          const ready = !carts || (yield* carts.prepare(claimed));
          if (adapter) {
            const observed = yield* observe(
              claimed,
              adapter,
              claimed.sessionId ? { sessionId: claimed.sessionId } : "recover",
            );
            if (ready) session = observed;
          }
        }
        yield* Effect.promise(() => checkouts.release(claimed, dueAt));
      }
      const current = yield* Effect.promise(() => checkouts.find(checkoutId));
      if (!current) return { checkoutId, status: "pending" };
      row = current;
    }
    if (row.status === "paid") {
      return {
        checkoutId,
        status: "paid",
        fulfilment: row.fulfilledAt === null ? "pending" : "fulfilled",
        refunded: yield* Effect.promise(() => refunds.total(checkoutId)),
      };
    }
    if (row.status === "expired") return { checkoutId, status: "expired" };
    if (session?.status === "open" && session.id === row.sessionId) {
      return { checkoutId, status: "ready", action: session.action };
    }
    return { checkoutId, status: "pending" };
  });

  const attempt = Effect.fnUntraced(function* (
    { buyer, idempotencyKey, ...terms }: CheckoutInput,
    createdAt?: number,
  ): Effect.fn.Return<Attempt | null> {
    if (terms.amount > 0 && !supportsPayment(provider.capabilities, terms)) return null;
    return {
      buyer,
      idempotencyKey,
      terms,
      checkoutId: crypto.randomUUID(),
      createdAt: createdAt ?? (yield* Clock.currentTimeMillis),
      provider: provider.provider,
      merchant: provider.merchant,
    };
  });

  const start = Effect.fnUntraced(function* (
    input: CheckoutInput,
  ): Effect.fn.Return<CheckoutResult> {
    const decoded = decodeInput(input);
    if (Option.isNone(decoded)) return { status: "invalid" };
    const { buyer, idempotencyKey, ...terms } = decoded.value;
    let row = yield* Effect.promise(() => checkouts.byKey({ buyer, idempotencyKey }));
    if (!row) {
      const original = yield* attempt(decoded.value);
      if (!original) return { status: "unsupported" };
      row = yield* Effect.promise(() => checkouts.insert(original));
    }
    if (!row || !sameTerms(terms, row.terms)) return { status: "conflict" };
    return yield* refresh(row, "start");
  });

  const status = Effect.fnUntraced(function* ({
    checkoutId,
    buyer,
  }: Pick<Attempt, "checkoutId" | "buyer">) {
    const row = yield* Effect.promise(() =>
      checkouts.byId(checkoutId, (saved) => saved.buyer === buyer),
    );
    return row && (yield* refresh(row, "status"));
  });

  const recover = Effect.fnUntraced(function* (scope: PurchaseKey) {
    const row = yield* Effect.promise(() => checkouts.byKey(scope));
    return row && (yield* refresh(row, "status"));
  });

  const webhook = Effect.fnUntraced(function* (event: PaymentWebhook) {
    const adapter = account(event);
    if (!adapter) return false;
    const notice = yield* tryExternal(() => adapter.verify(event.body, event.headers));
    if (!notice?.sessionId) return false;
    const row = yield* Effect.promise(() =>
      checkouts.byId(notice.checkoutId, (saved) => account(saved) === adapter),
    );
    if (!row || row.status === "creating" || (row.sessionId && row.sessionId !== notice.sessionId))
      return false;
    if (row.status === "paid") return true;
    return (yield* observe(row, adapter, notice)) !== null;
  });

  const drain = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    const pending = yield* Effect.promise(() => checkouts.pending(now));
    for (const row of pending) yield* refresh(row, "drain");
    for (let i = 0; i < 10; i++) {
      const row = yield* Effect.promise(() => checkouts.claimPaid(now));
      if (!row) break;
      yield* Effect.promise(() => refunds.restore(row));
      const delivered =
        (!carts || (yield* carts.prepare(row))) &&
        (yield* Effect.isSuccess(fulfil(purchase(row, row.paymentId))));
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
      refund: refunds.refund,
      staff: staffPayments(db, review),
    },
    checkouts,
    attempt,
    resume: (row: Checkouts.Checkout) => refresh(row, "start"),
  };
}
