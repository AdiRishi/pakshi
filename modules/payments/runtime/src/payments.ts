import type { D1PreparedStatement } from "@cloudflare/workers-types";
import {
  supportsPayment,
  type PaymentProvider,
  type PaymentSession,
} from "@pakshi/payment-service";
import {
  paymentRequest,
  type Attempt,
  type CheckoutStatus,
  type PurchaseKey,
  type Terms,
} from "@repo/checkout";
import { Clock, Effect, Option } from "effect";

import * as Checkouts from "./checkouts.js";
import * as Refunds from "./refunds.js";

export interface PaymentsOptions extends Refunds.Options {
  readonly provider: PaymentProvider;
  readonly previousProviders?: readonly PaymentProvider[] | undefined;
  /** Apply the saved terms idempotently by checkoutId, including after a lost reply. */
  readonly fulfil: (purchase: Checkouts.Paid) => Effect.Effect<void, string>;
  /**
   * Statements that free what the checkout holds. They run straight after the write that closes it.
   * Null keeps the checkout open, because nothing here can free its goods.
   */
  readonly release: (row: Attempt, now: number) => readonly D1PreparedStatement[] | null;
}

/** `missing` means this database has no such checkout. `unreachable` means the merchant did not answer. */
export type Reconciliation = CheckoutStatus | { readonly status: "missing" | "unreachable" };

export interface PaymentWebhook extends Checkouts.Account {
  readonly body: string;
  readonly headers: Parameters<PaymentProvider["verify"]>[1];
}

function matches(row: Checkouts.Checkout, session: PaymentSession) {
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
export function paymentRuntime({
  db,
  provider,
  previousProviders = [],
  fulfil,
  onRefund,
  release,
}: PaymentsOptions) {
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
    const freed = release(row, now);
    if (!freed) return false;
    return yield* Effect.promise(() => checkouts.close(row, status, sessionId, freed));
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
          expiresAt: createdAt + Checkouts.sessionMillis,
          terms,
        };

  /** Only the request that inserted the checkout opens it. Any other waits for its lease. */
  const resume = (row: Checkouts.Checkout, fresh: Attempt | null) =>
    refresh(row, row.checkoutId === fresh?.checkoutId ? "open" : "read");

  const status = Effect.fnUntraced(function* ({
    checkoutId,
    buyer,
  }: Pick<Attempt, "checkoutId" | "buyer">) {
    const row = yield* Effect.promise(() => checkouts.find(checkoutId));
    return row?.buyer === buyer ? yield* refresh(row, "read") : null;
  });

  const cancel = (row: Checkouts.Checkout) => refresh(row, "cancel");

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

  /** Asks the merchants about open checkouts, and closes the ones whose time has run out. */
  const poll = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    const pending = yield* Effect.promise(() => checkouts.pending(now));
    yield* Effect.forEach(pending, (row) => refresh(row, "read"), {
      concurrency: 5,
      discard: true,
    });
  });

  /** Fulfils paid checkouts and applies verified refunds. */
  const deliver = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (let i = 0; i < 10; i++) {
      const row = yield* Effect.promise(() => checkouts.claimPaid(now));
      if (!row) break;
      const delivered = yield* Effect.isSuccess(fulfil(row));
      if (delivered) yield* Effect.promise(() => checkouts.fulfilled(row, now));
      else yield* Effect.promise(() => checkouts.release(row, now + Checkouts.leaseMillis));
    }
    yield* refunds.drain(now);
  });

  return {
    initialize,
    checkouts,
    attempt,
    resume,
    status,
    cancel,
    reconcile,
    webhook,
    poll,
    deliver,
    refund: refunds.refund,
  };
}
