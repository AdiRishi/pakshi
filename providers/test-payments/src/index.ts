import type { D1Database } from "@cloudflare/workers-types";
import {
  supportsPayment,
  type PaymentCapability,
  type PaymentProvider,
  type PaymentRequest,
  type PaymentSession,
} from "@pakshi/payment-service";

import { checkoutPage, decision, endpoints, privateHeaders, type Checkout } from "./checkout.ts";
import { refundLedger, refundsOf, refundTable, type RefundOutcome } from "./refunds.ts";
import { signedWebhooks, type Delivery, type Notify } from "./webhooks.ts";

export interface TestPaymentsOptions {
  readonly db: Pick<D1Database, "prepare" | "batch">;
  readonly merchant: string;
  /** Public origin of the host that serves the simulated checkout. */
  readonly origin: string;
  readonly siteOrigin: string;
  /** Public prefix before test-payments/, for example /projects/walks/staff/. */
  readonly basePath?: string;
  readonly currencies?: readonly string[];
  readonly settings?: {
    readonly loseStartReply?: boolean;
    readonly payment?: "paid" | "delayed" | "declined";
    readonly webhook?: "immediate" | "delayed";
    readonly refund?: RefundOutcome;
  };
}

const sessions = `CREATE TABLE IF NOT EXISTS test_payment_sessions (
  id TEXT PRIMARY KEY, merchant TEXT NOT NULL, checkout_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL,
  title TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL, return_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'processing', 'cancelled', 'declined', 'paid')),
  payment_id TEXT UNIQUE, webhook_key TEXT, webhook_attempts INTEGER DEFAULT 0,
  UNIQUE (merchant, checkout_id),
  CHECK ((status = 'paid') = (payment_id IS NOT NULL)),
  CHECK ((status = 'open') = (webhook_key IS NULL))
) STRICT`;

type Session = {
  readonly id: string;
  readonly token: string;
} & (
  | { readonly status: "paid"; readonly paymentId: string }
  | { readonly status: Exclude<Checkout["status"], "paid">; readonly paymentId: null }
);

function secret() {
  return crypto.getRandomValues(new Uint8Array(32)).toHex();
}

const supportedCurrencies = Intl.supportedValuesOf("currency");

export function makeTestPayments(options: TestPaymentsOptions) {
  const { db, merchant, settings = {}, currencies = supportedCurrencies } = options;
  const urls = endpoints(options);
  if (
    !merchant ||
    merchant !== merchant.trim() ||
    currencies.some((code) => !supportedCurrencies.includes(code))
  ) {
    throw new Error("Expected a test merchant and valid currency codes.");
  }
  const capabilities: PaymentCapability[] = currencies.map((currency) => ({
    currency,
    presentation: "hosted",
  }));
  const account = { provider: "simulated", merchant };
  const { verify, deliver } = signedWebhooks(db, account);

  async function initialize() {
    await db.batch([
      db.prepare(sessions),
      db.prepare(`CREATE INDEX IF NOT EXISTS test_payment_notices
        ON test_payment_sessions(merchant, webhook_attempts)
        WHERE status != 'open' AND webhook_attempts IS NOT NULL`),
      db.prepare(refundTable),
      db.prepare(`CREATE INDEX IF NOT EXISTS test_payment_balance
        ON test_payment_refunds(session_id) WHERE status = 'succeeded'`),
    ]);
  }

  async function find(request: PaymentRequest): Promise<PaymentSession | null> {
    const { checkoutId, amount, currency, title, createdAt, returnUrl, presentation } = request;
    if (presentation !== "hosted") return null;
    const row = await db
      .prepare(`SELECT id, token, status, payment_id AS paymentId FROM test_payment_sessions
      WHERE merchant = ? AND checkout_id = ? AND amount = ? AND currency = ?
        AND title = ? AND created_at = ? AND return_url = ?`)
      .bind(merchant, checkoutId, amount, currency, title, createdAt, returnUrl)
      .first<Session>();
    if (!row) return null;
    const terms = { id: row.id, checkoutId, amount, currency };
    switch (row.status) {
      case "open":
        if (!urls.returnToSite(returnUrl)) return null;
        return {
          ...terms,
          status: "open",
          action: { kind: "hosted", url: urls.checkout + row.token },
        };
      case "processing":
        return { ...terms, status: "pending" };
      case "paid":
        return { ...terms, status: "paid", paymentId: row.paymentId };
      case "cancelled":
      case "declined":
        return { ...terms, status: "expired" };
    }
  }

  async function read(request: PaymentRequest, sessionId: string) {
    const session = await find(request);
    if (!session || session.id !== sessionId) throw new Error("Test checkout mismatch.");
    return session;
  }

  const provider = {
    ...account,
    capabilities,
    refunds: refundLedger(db, merchant, settings.refund),
    reversals: (_request, paymentId) => refundsOf(db, merchant, paymentId),
    verify,
    find,
    async start(request) {
      const { checkoutId, amount, currency, title, createdAt, returnUrl } = request;
      if (
        !supportsPayment(capabilities, request) ||
        !Number.isSafeInteger(amount) ||
        amount < 1 ||
        !checkoutId ||
        !urls.returnToSite(returnUrl)
      ) {
        return { status: "rejected" };
      }
      const result = await db
        .prepare(`INSERT INTO test_payment_sessions
        (merchant, checkout_id, id, token, amount, currency, title, created_at, return_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (merchant, checkout_id) DO NOTHING`)
        .bind(
          merchant,
          checkoutId,
          crypto.randomUUID(),
          secret(),
          amount,
          currency,
          title,
          createdAt,
          returnUrl,
        )
        .run();
      if (settings.loseStartReply && result.meta.changes)
        throw new Error("Test checkout reply lost.");
      const session = await find(request);
      if (!session) throw new Error("Test checkout terms mismatch.");
      return session;
    },
    read,
    async expire(request, sessionId) {
      await db
        .prepare(`UPDATE test_payment_sessions
        SET status = 'cancelled', webhook_key = ?, webhook_attempts = NULL
        WHERE merchant = ? AND id = ? AND status = 'open'`)
        .bind(secret(), merchant, sessionId)
        .run();
      return read(request, sessionId);
    },
  } satisfies PaymentProvider;

  async function fetch(request: Request, notify: Notify) {
    const token = urls.token(request);
    const notFound = () =>
      new Response("Checkout not found.", { status: 404, headers: privateHeaders });
    if (!token) return notFound();
    if (request.method !== "GET" && request.method !== "POST") {
      return new Response(null, {
        status: 405,
        headers: { ...privateHeaders, Allow: "GET, POST" },
      });
    }
    const row = await db
      .prepare(`SELECT title, amount, currency, status, return_url AS returnUrl
      FROM test_payment_sessions WHERE merchant = ? AND token = ?`)
      .bind(merchant, token)
      .first<Checkout>();
    if (!row) return notFound();
    const location = urls.returnToSite(row.returnUrl);
    if (!location) return notFound();
    if (request.method === "GET") return checkoutPage(merchant, row, location);
    const choice = await decision(request, urls.origin);
    if (choice instanceof Response) return choice;
    const status =
      choice === "cancel"
        ? "cancelled"
        : settings.payment === "delayed"
          ? "processing"
          : (settings.payment ?? "paid");
    const notice = await db
      .prepare(`UPDATE test_payment_sessions SET status = ?, payment_id = ?, webhook_key = ?
      WHERE merchant = ? AND token = ? AND status = 'open'
      RETURNING id, webhook_key AS webhookKey`)
      .bind(status, status === "paid" ? crypto.randomUUID() : null, secret(), merchant, token)
      .first<Delivery>();
    if (notice && status !== "processing" && settings.webhook !== "delayed") {
      await deliver(notice, notify);
    }
    return new Response(null, { status: 303, headers: { ...privateHeaders, location } });
  }

  async function drain(notify: Notify) {
    const pending = await db
      .prepare(`SELECT id, status, webhook_key AS webhookKey FROM test_payment_sessions
      WHERE merchant = ? AND status != 'open' AND webhook_attempts IS NOT NULL
      ORDER BY webhook_attempts, rowid LIMIT 10`)
      .bind(merchant)
      .all<Delivery & Pick<Checkout, "status">>();
    for (const row of pending.results) {
      if (row.status === "processing") {
        await db
          .prepare(`UPDATE test_payment_sessions SET status = 'paid', payment_id = ?
          WHERE merchant = ? AND id = ? AND status = 'processing'`)
          .bind(crypto.randomUUID(), merchant, row.id)
          .run();
      }
      await deliver(row, notify);
    }
  }

  return { provider, initialize, fetch, drain };
}
