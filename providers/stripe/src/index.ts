import {
  type PaymentCapability,
  type PaymentProvider,
  type PaymentRefund,
  type PaymentRejection,
  type PaymentRequest,
  type PaymentReversal,
  type PaymentSession,
  type RefundRequest,
  supportsPayment,
} from "@pakshi/payment-service";
import Stripe from "stripe";

export interface StripeSettings {
  readonly secretKey: string;
  readonly webhookSecret: string;
  readonly merchant: string;
  readonly capabilities: readonly PaymentCapability[];
  readonly publishableKey?: string;
  readonly enableRefunds?: boolean;
}

const timeout = 8_000;

// Stripe may discard an API v1 idempotency key after 24 hours. Leave time for delivery.
function withinReplayWindow(createdAt: number) {
  const age = Date.now() - createdAt;
  return age >= 0 && age < 24 * 60 * 60 * 1000 - timeout;
}

/** Stripe evaluated the request and created nothing. Any other error leaves the outcome unknown. */
async function orRejection<A>(creation: Promise<A>): Promise<A | PaymentRejection> {
  try {
    return await creation;
  } catch (error) {
    const { StripeCardError, StripeInvalidRequestError } = Stripe.errors;
    if (error instanceof StripeInvalidRequestError || error instanceof StripeCardError)
      return { status: "rejected" };
    throw error;
  }
}

/** The buyer can still pay from this state, including while their bank asks for approval. */
const payable = new Set<Stripe.PaymentIntent.Status>([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
]);

/** Only Checkout can confirm its intent, so a bank's rejection after the buyer has finished is final. */
function isOver(session: Stripe.Checkout.Session, intent: Stripe.PaymentIntent | null) {
  if (session.payment_status !== "unpaid") return false;
  if (session.status === "expired")
    return intent?.status !== "processing" && intent?.status !== "succeeded";
  return (
    session.status === "complete" &&
    (intent?.status === "requires_payment_method" || intent?.status === "canceled")
  );
}

const disputeOutcomes = new Map<string, PaymentRefund["status"]>([
  ["lost", "succeeded"],
  ["won", "failed"],
  ["prevented", "failed"],
]);

function refundStatus({ status }: Stripe.Refund): PaymentRefund["status"] {
  if (status === "succeeded") return status;
  return status === "failed" || status === "canceled" ? "failed" : "pending";
}

function paymentIntentId(payment: Stripe.PaymentIntent | string | null) {
  return payment instanceof Object ? payment.id : payment;
}

export function stripeProvider({
  secretKey,
  webhookSecret,
  merchant,
  capabilities,
  publishableKey,
  enableRefunds,
}: StripeSettings): PaymentProvider {
  if (
    !/^(sk|rk)_test_\w+$/u.test(secretKey) ||
    !/^acct_\w+$/u.test(merchant) ||
    !/^whsec_\w+$/u.test(webhookSecret) ||
    (publishableKey !== undefined && !/^pk_test_\w+$/u.test(publishableKey)) ||
    (!publishableKey && capabilities.some(({ presentation }) => presentation === "embedded"))
  ) {
    throw new Error("Expected Stripe test credentials and a merchant account ID.");
  }
  const stripe = new Stripe(secretKey, {
    maxNetworkRetries: 0,
    timeout,
  });

  async function forMerchant<A>(action: (account: Stripe.Account) => Promise<A>): Promise<A> {
    try {
      const account = await stripe.accounts.retrieveCurrent();
      if (account.id !== merchant) throw new Error("Stripe account mismatch.");
      return await action(account);
    } catch {
      throw new Error("Could not confirm the Stripe checkout.");
    }
  }

  async function readIntent(
    paymentId: string,
    terms: Pick<PaymentRequest, "checkoutId" | "amount" | "currency">,
  ) {
    const intent = await stripe.paymentIntents.retrieve(paymentId);
    if (
      intent.object !== "payment_intent" ||
      intent.id !== paymentId ||
      intent.livemode !== false ||
      intent.on_behalf_of ||
      intent.transfer_data ||
      intent.metadata.checkout_id !== terms.checkoutId ||
      intent.amount !== terms.amount ||
      intent.currency !== terms.currency.toLowerCase()
    ) {
      throw new Error("Stripe payment mismatch.");
    }
    return intent;
  }

  async function retrieve(
    { checkoutId, amount, currency, presentation }: PaymentRequest,
    sessionId: string,
  ): Promise<PaymentSession> {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (
      !sessionId ||
      session.id !== sessionId ||
      session.object !== "checkout.session" ||
      session.livemode !== false ||
      session.mode !== "payment" ||
      session.ui_mode !== (presentation === "embedded" ? "embedded_page" : "hosted_page") ||
      session.client_reference_id !== checkoutId ||
      session.amount_total !== amount ||
      session.currency !== currency.toLowerCase()
    ) {
      throw new Error("Stripe checkout terms mismatch.");
    }
    const terms = { id: session.id, checkoutId, amount, currency };
    const paymentId = paymentIntentId(session.payment_intent);
    const intent = paymentId ? await readIntent(paymentId, terms) : null;
    if (
      session.status === "complete" &&
      session.payment_status === "paid" &&
      intent?.status === "succeeded" &&
      intent.amount_received === amount
    ) {
      return { ...terms, status: "paid", paymentId: intent.id };
    }
    if (isOver(session, intent)) return { ...terms, status: "expired" };
    if (
      session.status === "open" &&
      session.payment_status === "unpaid" &&
      (!intent || payable.has(intent.status))
    ) {
      if (presentation === "hosted" && session.url?.startsWith("https://checkout.stripe.com/")) {
        return { ...terms, status: "open", action: { kind: "hosted", url: session.url } };
      }
      if (presentation === "embedded" && session.client_secret?.trim() && publishableKey) {
        return {
          ...terms,
          status: "open",
          action: {
            kind: "embedded",
            provider: "stripe",
            clientSecret: session.client_secret,
            publishableKey,
          },
        };
      }
      throw new Error("Missing Stripe checkout action.");
    }
    return { ...terms, status: "pending" };
  }

  function start(request: PaymentRequest) {
    return forMerchant(async (account) => {
      const { checkoutId, title, amount, currency, returnUrl, presentation } = request;
      if (!withinReplayWindow(request.createdAt)) throw new Error("Unresolved Stripe checkout.");
      if (
        !account.charges_enabled ||
        !supportsPayment(capabilities, request) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        !checkoutId
      ) {
        return { status: "rejected" } as const;
      }
      const created = await orRejection(
        stripe.checkout.sessions.create(
          {
            mode: "payment",
            ...(presentation === "embedded"
              ? { ui_mode: "embedded_page", return_url: returnUrl }
              : { ui_mode: "hosted_page", success_url: returnUrl, cancel_url: returnUrl }),
            client_reference_id: checkoutId,
            expires_at: Math.floor(request.expiresAt / 1000),
            payment_intent_data: { metadata: { checkout_id: checkoutId } },
            adaptive_pricing: { enabled: false },
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: currency.toLowerCase(),
                  unit_amount: amount,
                  product_data: { name: title },
                },
              },
            ],
          },
          { idempotencyKey: checkoutId },
        ),
      );
      if (!("id" in created)) return created;
      // An idempotent replay returns the original response, even for a completed session.
      return retrieve(request, created.id);
    });
  }

  function find(request: PaymentRequest) {
    return forMerchant(async () => {
      // Allow a minute for the difference between Stripe's clock and this one.
      const created = {
        gte: Math.floor(request.createdAt / 1000) - 60,
        lte: Math.ceil(request.expiresAt / 1000) + 60,
      };
      for await (const session of stripe.checkout.sessions.list({ created, limit: 100 })) {
        if (session.client_reference_id === request.checkoutId)
          return retrieve(request, session.id);
      }
      return null;
    });
  }

  async function readRefund(
    { payment, amount, reference }: RefundRequest,
    refundId: string,
  ): Promise<PaymentRefund> {
    const refund = await stripe.refunds.retrieve(refundId);
    if (
      refund.object !== "refund" ||
      refund.id !== refundId ||
      paymentIntentId(refund.payment_intent) !== payment.paymentId ||
      refund.metadata?.checkout_id !== payment.checkoutId ||
      refund.metadata.refund_reference !== reference ||
      refund.amount !== amount ||
      refund.currency !== payment.currency.toLowerCase()
    ) {
      throw new Error("Stripe refund mismatch.");
    }
    return {
      id: refund.id,
      paymentId: payment.paymentId,
      amount,
      currency: payment.currency,
      status: refundStatus(refund),
    };
  }

  function reversals({ currency }: PaymentRequest, paymentId: string) {
    return forMerchant(async () => {
      const found: PaymentReversal[] = [];
      const add = (reversal: PaymentReversal, itsCurrency: string) => {
        if (itsCurrency !== currency.toLowerCase()) throw new Error("Stripe reversal mismatch.");
        found.push(reversal);
      };
      const query = { payment_intent: paymentId, limit: 100 };
      for await (const refund of stripe.refunds.list(query)) {
        const { id, amount, metadata } = refund;
        const reference = metadata?.refund_reference ?? null;
        add(
          { id, kind: "refund", reference, amount, status: refundStatus(refund) },
          refund.currency,
        );
      }
      for await (const { id, amount, status, ...dispute } of stripe.disputes.list(query)) {
        // A bank's early inquiry takes no money, and a refund can still settle it.
        if (status.startsWith("warning_")) continue;
        const outcome = disputeOutcomes.get(status) ?? "pending";
        add({ id, kind: "dispute", reference: null, amount, status: outcome }, dispute.currency);
      }
      return found;
    });
  }

  const provider: PaymentProvider = {
    provider: "stripe",
    merchant,
    capabilities,
    start,
    find,
    read(request, sessionId) {
      return forMerchant(() => retrieve(request, sessionId));
    },
    expire(request, sessionId) {
      return forMerchant(async () => {
        // Stripe refuses once the session is complete or has already expired.
        await orRejection(stripe.checkout.sessions.expire(sessionId));
        return retrieve(request, sessionId);
      });
    },
    reversals,
    async verify(body, headers) {
      const signature = headers.get("stripe-signature");
      if (!signature) return null;
      const event = await stripe.webhooks
        .constructEventAsync(
          body,
          signature,
          webhookSecret,
          undefined,
          Stripe.createSubtleCryptoProvider(),
        )
        .catch(() => null);
      if (
        event?.object !== "event" ||
        event.livemode !== false ||
        (event.account && event.account !== merchant)
      ) {
        return null;
      }
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.expired":
        case "checkout.session.async_payment_succeeded":
        case "checkout.session.async_payment_failed": {
          const session = event.data?.object;
          if (
            session?.object !== "checkout.session" ||
            !session.id ||
            session.livemode !== false ||
            session.mode !== "payment" ||
            !session.client_reference_id
          ) {
            return null;
          }
          return { sessionId: session.id, checkoutId: session.client_reference_id };
        }
        case "charge.refunded":
        case "refund.created":
        case "refund.updated":
        case "refund.failed":
        case "charge.dispute.created":
        case "charge.dispute.updated":
        case "charge.dispute.closed": {
          const paymentId = paymentIntentId(event.data.object.payment_intent);
          return paymentId ? { paymentId } : null;
        }
        default:
          return null;
      }
    },
  };
  if (!enableRefunds) return provider;
  return {
    ...provider,
    refunds: {
      start(request) {
        return forMerchant(async () => {
          const { payment, reference, amount } = request;
          const intent = await readIntent(payment.paymentId, payment);
          if (
            intent.status !== "succeeded" ||
            intent.amount_received !== payment.amount ||
            !Number.isSafeInteger(amount) ||
            amount <= 0 ||
            amount > payment.amount ||
            !reference
          ) {
            throw new Error("Invalid Stripe refund.");
          }
          if (!withinReplayWindow(request.createdAt)) {
            const page = await stripe.refunds.list({
              payment_intent: payment.paymentId,
              limit: 100,
            });
            const matches = page.data.filter(
              (item) => item.metadata?.refund_reference === reference,
            );
            const [existing] = matches;
            if (!existing || matches.length !== 1 || page.has_more) {
              throw new Error("Unresolved Stripe refund.");
            }
            return readRefund(request, existing.id);
          }
          const refund = await orRejection(
            stripe.refunds.create(
              {
                payment_intent: payment.paymentId,
                amount,
                metadata: { checkout_id: payment.checkoutId, refund_reference: reference },
              },
              { idempotencyKey: `refund:${reference}` },
            ),
          );
          return "id" in refund ? readRefund(request, refund.id) : refund;
        });
      },
    },
  };
}
