import type {
  PaymentNotice,
  PaymentProvider,
  PaymentRefund,
  PaymentRejection,
  PaymentRequest,
  PaymentReversal,
  PaymentSession,
  RefundRequest,
} from "@pakshi/payment-service";
import { env } from "cloudflare:workers";
import { Effect, Equal } from "effect";

import * as Payments from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

export const audio = {
  buyer: "user:alex",
  idempotencyKey: "purchase-42",
  offer: "harbour-audio",
  title: "Harbour Loop",
  amount: 800,
  currency: "GBP",
  presentation: "hosted",
  returnUrl: "https://walks.example/thank-you",
  fulfilment: { kind: "access", customerId: "kim", resource: "harbour-loop" },
} satisfies Payments.CheckoutInput;

export class Merchant implements PaymentProvider {
  readonly provider = "simulated";
  readonly merchant: string;
  readonly capabilities: PaymentProvider["capabilities"] = [
    { currency: "GBP", presentation: "hosted" },
    { currency: "GBP", presentation: "embedded" },
  ];
  readonly sessions = new Map<string, { request: PaymentRequest; current: PaymentSession }>();
  readonly notices = new Map<string, PaymentNotice>();
  loseReply = false;
  refuse = false;
  unavailable = false;

  constructor(merchant = "walks") {
    this.merchant = merchant;
  }

  async start(request: PaymentRequest): Promise<PaymentSession | PaymentRejection> {
    if (this.refuse) return { status: "rejected" };
    const id = crypto.randomUUID();
    const { checkoutId, amount, currency } = request;
    const current: PaymentSession = {
      id,
      checkoutId,
      amount,
      currency,
      status: "open",
      action:
        request.presentation === "hosted"
          ? { kind: "hosted", url: "https://pay.example/" + id }
          : { kind: "embedded", provider: "mips", url: "https://pay.example/" + id },
    };
    this.sessions.set(id, { request, current });
    if (this.loseReply) throw new Error("Response lost after opening a session");
    return current;
  }

  async find(request: PaymentRequest) {
    if (this.unavailable) throw new Error("The merchant is down");
    return (
      Array.from(this.sessions.values()).find((session) => Equal.equals(session.request, request))
        ?.current ?? null
    );
  }

  async read(request: PaymentRequest, sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (this.unavailable || !session || !Equal.equals(request, session.request)) {
      throw new Error("No matching session");
    }
    return session.current;
  }

  async expire(request: PaymentRequest, sessionId: string) {
    const current = await this.read(request, sessionId);
    if (current.status === "open") this.close(request.checkoutId);
    return this.read(request, sessionId);
  }

  session(checkoutId: string) {
    const saved = Array.from(this.sessions.values()).find(
      (session) => session.request.checkoutId === checkoutId,
    );
    if (!saved) throw new Error("No payable session");
    return saved;
  }

  close(checkoutId: string) {
    const session = this.session(checkoutId);
    const { id, amount, currency } = session.current;
    session.current = { id, amount, currency, checkoutId, status: "expired" };
  }

  pay(checkoutId: string, paymentId: string = crypto.randomUUID()) {
    const session = this.session(checkoutId);
    const { id, amount, currency } = session.current;
    session.current = { id, amount, currency, checkoutId, status: "paid", paymentId };
  }

  async reversals(
    _request: PaymentRequest,
    _paymentId: string,
  ): Promise<readonly PaymentReversal[]> {
    return [];
  }

  notice(checkoutId: string, sessionId = this.session(checkoutId).current.id) {
    return this.announce({ checkoutId, sessionId });
  }

  protected announce(notice: PaymentNotice) {
    const body = " " + JSON.stringify({ ...notice, event: crypto.randomUUID() }) + "\n";
    this.notices.set(body, notice);
    return {
      provider: this.provider,
      merchant: this.merchant,
      body,
      headers: new Headers({ "X-Signature": this.merchant }),
    };
  }

  async verify(body: string, headers: { get(name: string): string | null }) {
    return headers.get("X-Signature") === this.merchant ? (this.notices.get(body) ?? null) : null;
  }
}

export class RefundingMerchant extends Merchant {
  readonly issued = new Map<string, { request: RefundRequest; result: PaymentRefund }>();
  /** Refunds and disputes that started in the merchant's dashboard, by payment ID. */
  readonly outside = new Map<string, PaymentReversal[]>();
  nextStatus: PaymentRefund["status"] | "rejected" = "succeeded";
  loseRefundReply = false;
  reported: Partial<PaymentRefund> = {};

  readonly refunds = {
    start: async (request: RefundRequest) => {
      const previous = this.issued.get(request.reference);
      if (previous) {
        if (!Equal.equals(previous.request, request)) throw new Error("Different refund terms");
        return { ...previous.result, ...this.reported };
      }
      if (this.nextStatus === "rejected") return { status: this.nextStatus };
      const result: PaymentRefund = {
        id: crypto.randomUUID(),
        paymentId: request.payment.paymentId,
        amount: request.amount,
        currency: request.payment.currency,
        status: this.nextStatus,
      };
      this.issued.set(request.reference, { request, result });
      if (this.loseRefundReply) throw new Error("Reply lost");
      return { ...result, ...this.reported };
    },
  };

  override async reversals(_request: PaymentRequest, paymentId: string) {
    if (this.unavailable) throw new Error("The merchant is down");
    const ours = Array.from(this.issued, ([reference, { result }]) => ({ reference, ...result }))
      .filter((refund) => refund.paymentId === paymentId)
      .map(({ id, reference, amount, status }): PaymentReversal => ({
        id,
        kind: "refund",
        reference,
        amount: this.reported.amount ?? amount,
        status: this.reported.status ?? status,
      }));
    return [...ours, ...(this.outside.get(paymentId) ?? [])];
  }

  /** Records what staff or a bank did outside Pakshi, and returns the merchant's notice of it. */
  reverse(checkoutId: string, reversal: Omit<PaymentReversal, "reference">) {
    const { current } = this.session(checkoutId);
    if (current.status !== "paid") throw new Error(current.status);
    const { paymentId } = current;
    const others = (this.outside.get(paymentId) ?? []).filter(({ id }) => id !== reversal.id);
    this.outside.set(paymentId, [...others, { ...reversal, reference: null }]);
    return this.announce({ paymentId });
  }
}

type FixtureOptions = Partial<Pick<Payments.PaymentsOptions, "fulfil" | "onRefund">> & {
  provider?: Merchant;
};

export const setup = Effect.fnUntraced(function* (options: FixtureOptions = {}) {
  const merchant = options.provider ?? new Merchant();
  const grants = new Map<string, Payments.PaidCheckout>();
  const reversals = new Map<string, Payments.RefundedCheckout>();
  const config: Payments.PaymentsOptions = {
    db: env.DB,
    provider: merchant,
    fulfil: (checkout) =>
      Effect.sync(() => {
        grants.set(checkout.checkoutId, checkout);
      }),
    onRefund: (refund) =>
      Effect.sync(() => {
        reversals.set(refund.refundId, refund);
      }),
    ...options,
  };
  const payments = Payments.makePayments(config);
  yield* payments.initialize();
  return { merchant, grants, reversals, config, payments };
});

export const open = Effect.fnUntraced(function* (
  payments: ReturnType<typeof Payments.makePayments>,
  input: Payments.CheckoutInput = audio,
) {
  const result = yield* payments.start(input);
  if (result.status !== "ready") throw new Error(result.status);
  return result;
});
