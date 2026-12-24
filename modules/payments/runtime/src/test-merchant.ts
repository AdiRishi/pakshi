import type {
  PaymentNotice,
  PaymentProvider,
  PaymentRequest,
  PaymentSession,
  RefundRequest,
} from "@pakshi/payment-service";
import type { Database } from "@pakshi/runtime";
import { and, eq, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { testRefunds, testSessions } from "./tables.js";
import { checkoutPage, decision, privateHeaders } from "./test-page.js";

export const testMerchant = "test";
const shopName = "Pakshi test shop";
const hex = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes)).toHex();

function describe(row: typeof testSessions.$inferSelect, page: string): PaymentSession {
  const { id, checkoutId, amount, currency, status, paymentId } = row;
  const terms = { id, checkoutId, amount, currency };
  if (paymentId) return { ...terms, status: "paid", paymentId };
  if (status !== "open") return { ...terms, status: "expired" };
  return { ...terms, status, action: { kind: "hosted", url: page + row.token } };
}

/** Takes pretend payments on its own page at `address`, so a simulated site never needs an account. */
export function openTestMerchant({ db, run }: Database["Service"], address: string) {
  const page = address + "?session=";

  async function find({
    checkoutId,
    amount,
    currency,
    title,
    createdAt,
    returnUrl,
  }: PaymentRequest) {
    const [row] = await db
      .select()
      .from(testSessions)
      .where(
        and(
          eq(testSessions.checkoutId, checkoutId),
          eq(testSessions.amount, amount),
          eq(testSessions.currency, currency),
          eq(testSessions.title, title),
          eq(testSessions.createdAt, createdAt),
          eq(testSessions.returnUrl, returnUrl),
        ),
      );
    return row ? describe(row, page) : null;
  }

  async function read(request: PaymentRequest, sessionId: string) {
    const session = await find(request);
    if (session?.id !== sessionId) throw new Error("Test checkout mismatch.");
    return session;
  }

  async function findRefund({ payment, reference, amount, createdAt }: RefundRequest) {
    const [refund] = await db
      .select()
      .from(testRefunds)
      .where(eq(testRefunds.reference, reference));
    if (!refund) return null;
    if (
      refund.sessionId !== payment.id ||
      refund.amount !== amount ||
      refund.createdAt !== createdAt
    )
      throw new Error("Test refund mismatch.");
    const { paymentId, currency } = payment;
    return { id: refund.id, paymentId, amount, currency, status: "succeeded" } as const;
  }

  const provider: PaymentProvider = {
    provider: testMerchant,
    merchant: shopName,
    capabilities: Intl.supportedValuesOf("currency").map((currency) => ({
      currency,
      presentation: "hosted",
    })),
    find,
    read,
    async start(request) {
      const { checkoutId, amount, currency, title, createdAt, returnUrl } = request;
      await db
        .insert(testSessions)
        .values({
          id: crypto.randomUUID(),
          token: hex(32),
          status: "open",
          checkoutId,
          amount,
          currency,
          title,
          createdAt,
          returnUrl,
        })
        .onConflictDoNothing();
      const session = await find(request);
      if (!session) throw new Error("Test checkout terms mismatch.");
      return session;
    },
    async expire(request, sessionId) {
      await db
        .update(testSessions)
        .set({ status: "cancelled" })
        .where(and(eq(testSessions.id, sessionId), eq(testSessions.status, "open")));
      return read(request, sessionId);
    },
    async reversals(_request, paymentId) {
      const rows = await db
        .select({
          id: testRefunds.id,
          reference: testRefunds.reference,
          amount: testRefunds.amount,
          returnedAt: testRefunds.createdAt,
        })
        .from(testRefunds)
        .innerJoin(testSessions, eq(testRefunds.sessionId, testSessions.id))
        .where(eq(testSessions.paymentId, paymentId))
        .orderBy(testRefunds.createdAt);
      return rows.map((row) => ({ ...row, kind: "refund", status: "succeeded" }));
    },
    // Its page tells Payments about a payment itself, so nothing arrives from outside.
    verify: async () => "forged",
    check: async () => {},
    refunds: {
      async start(request) {
        const { payment, reference, amount, createdAt } = request;
        await db.run(sql`INSERT INTO ${testRefunds} (id, reference, session_id, amount, created_at)
          SELECT ${crypto.randomUUID()}, ${reference}, id, ${amount}, ${createdAt}
          FROM ${testSessions} WHERE id = ${payment.id} AND payment_id = ${payment.paymentId}
            AND ${amount} <= amount - (SELECT coalesce(sum(r.amount), 0)
              FROM payments_test_refunds r WHERE r.session_id = ${payment.id})
          ON CONFLICT (reference) DO NOTHING`);
        return (await findRefund(request)) ?? { status: "rejected" };
      },
    },
  };

  /** Serves the payment page, and calls `settled` when the buyer pays or cancels there. */
  const serve = Effect.fnUntraced(function* <R>(
    request: Request,
    settled: (notice: PaymentNotice) => Effect.Effect<boolean, Error, R>,
  ) {
    if (request.method !== "GET" && request.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { ...privateHeaders, Allow: "GET, POST" },
      });
    const { searchParams } = new URL(request.url);
    const mine = eq(testSessions.token, searchParams.get("session") ?? "");
    const [row] = yield* run(db.select().from(testSessions).where(mine));
    if (!row) return new Response("Checkout not found.", { status: 404, headers: privateHeaders });
    if (request.method === "GET") return checkoutPage(shopName, row);
    const choice = yield* Effect.promise(() => decision(request, new URL(address).origin));
    if (choice instanceof Response) return choice;
    const [changed] = yield* run(
      db
        .update(testSessions)
        .set(
          choice === "pay"
            ? { status: "paid", paymentId: crypto.randomUUID() }
            : { status: "cancelled" },
        )
        .where(and(mine, eq(testSessions.status, "open")))
        .returning(),
    );
    // If this fails, the checkout's next check finds the payment, as it does for a lost notice.
    if (changed)
      yield* settled({ checkoutId: changed.checkoutId, sessionId: changed.id }).pipe(
        Effect.catch(({ message }) =>
          Effect.sync(() => console.error(`The test payment will be found later. ${message}`)),
        ),
      );
    return new Response(null, {
      status: 303,
      headers: { ...privateHeaders, location: row.returnUrl },
    });
  });

  return { provider, serve };
}
