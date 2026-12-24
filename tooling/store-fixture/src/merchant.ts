import type {
  KnownCheckout,
  PaymentNotice,
  PaymentProvider,
  PaymentRefund,
  PaymentRejection,
  PaymentRequest,
  PaymentReversal,
  PaymentSession,
  RefundRequest,
} from "@pakshi/payment-service";
import { Equal } from "effect";

export class Merchant implements PaymentProvider {
  /** Also the name of this provider's module. */
  readonly provider: string;
  readonly merchant: string;
  readonly capabilities: PaymentProvider["capabilities"] = [
    { currency: "GBP", presentation: "hosted" },
    { currency: "GBP", presentation: "embedded" },
  ];
  readonly sessions = new Map<string, { request: PaymentRequest; current: PaymentSession }>();
  readonly notices = new Map<string, PaymentNotice | "unrelated">();
  loseReply = false;
  refuse = false;
  unavailable = false;

  constructor(merchant = "walks", provider = merchant) {
    this.provider = provider;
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

  /** Its keys can read its own sessions, and no others. As at Razorpay, they don't name an account. */
  async check(latest: KnownCheckout | null) {
    if (this.unavailable) throw new Error("The merchant is down");
    if (!latest) return;
    const mine = latest.merchant === this.merchant;
    if (this.sessions.has(latest.sessionId) !== mine) throw new Error("Another account's keys");
  }

  notice(checkoutId: string, sessionId = this.session(checkoutId).current.id) {
    return this.announce({ checkoutId, sessionId });
  }

  /** A message that this merchant signed. */
  announce(notice: PaymentNotice | "unrelated") {
    const body = " " + JSON.stringify({ notice, event: crypto.randomUUID() }) + "\n";
    this.notices.set(body, notice);
    return {
      provider: this.provider,
      body,
      headers: new Headers({ "X-Signature": this.merchant }),
    };
  }

  async verify(
    body: string,
    headers: { get(name: string): string | null },
  ): ReturnType<PaymentProvider["verify"]> {
    const signed = headers.get("X-Signature") === this.merchant;
    return (signed && this.notices.get(body)) || "forged";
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
