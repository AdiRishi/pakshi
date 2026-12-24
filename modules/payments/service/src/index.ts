export type PaymentPresentation = "hosted" | "embedded";

export interface PaymentCapability {
  readonly currency: string;
  readonly presentation: PaymentPresentation;
}

/** Save these terms before contacting the merchant. Times are in ms. */
export interface PaymentRequest extends PaymentCapability {
  readonly checkoutId: string;
  readonly title: string;
  /** Integer minor units in the specified currency. */
  readonly amount: number;
  readonly returnUrl: string;
  readonly createdAt: number;
  /** Set this as the session's own deadline where the merchant supports one. */
  readonly expiresAt: number;
}

/** Only the action of an open session can go to the buyer. */
export type PaymentAction =
  | { readonly kind: "hosted"; readonly url: string }
  | {
      readonly kind: "embedded";
      readonly provider: "stripe";
      readonly publishableKey: string;
      readonly clientSecret: string;
    }
  | {
      readonly kind: "embedded";
      readonly provider: "razorpay";
      readonly keyId: string;
      readonly orderId: string;
      readonly amount: number;
      readonly currency: string;
    }
  | { readonly kind: "embedded"; readonly provider: "mips"; readonly url: string };

export type PaymentSession = Pick<PaymentRequest, "checkoutId" | "amount" | "currency"> & {
  readonly id: string;
} & (
    | { readonly status: "open"; readonly action: PaymentAction }
    | { readonly status: "pending" | "expired" }
    | { readonly status: "paid"; readonly paymentId: string }
  );

/** The merchant refused, and nothing was created. */
export interface PaymentRejection {
  readonly status: "rejected";
}

export interface PaymentNotice {
  readonly checkoutId: string;
  readonly sessionId: string;
}

export interface RefundRequest {
  readonly payment: Extract<PaymentSession, { status: "paid" }>;
  /** A separate stable reference for each deliberate refund of this payment. */
  readonly reference: string;
  readonly amount: number;
  readonly createdAt: number;
}

export interface PaymentRefund {
  readonly id: string;
  readonly paymentId: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: "pending" | "succeeded" | "failed";
}

/** Throw when the outcome is unknown, such as after a timeout. */
export interface PaymentProvider {
  readonly provider: string;
  readonly merchant: string;
  readonly capabilities: readonly PaymentCapability[];
  /** Repeating the original request must return the same session or nothing a buyer can pay. */
  start(request: PaymentRequest): Promise<PaymentSession | PaymentRejection>;
  /** Look up a session by its checkout ID without creating one. */
  find(request: PaymentRequest): Promise<PaymentSession | null>;
  /** Reconcile against the merchant's current record and the original checkout terms. */
  read(request: PaymentRequest, sessionId: string): Promise<PaymentSession>;
  /** Stop taking payment. The result is `paid` if the buyer was first, or `pending` if a charge is in flight. */
  expire(request: PaymentRequest, sessionId: string): Promise<PaymentSession>;
  /** Pass the unmodified body. A notice identifies a session to read, never a settled payment. */
  verify(
    body: string,
    headers: { get(name: string): string | null },
  ): Promise<PaymentNotice | null>;
  readonly refunds?: {
    start(request: RefundRequest): Promise<PaymentRefund | PaymentRejection>;
    read(request: RefundRequest, refundId: string): Promise<PaymentRefund>;
  };
}

export function supportsPayment(
  capabilities: readonly PaymentCapability[],
  request: PaymentCapability,
): boolean {
  return capabilities.some(
    ({ currency, presentation }) =>
      currency === request.currency && presentation === request.presentation,
  );
}
