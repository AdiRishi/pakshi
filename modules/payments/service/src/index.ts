import type { InvalidRelease } from "@pakshi/runtime";
import type { PaymentAction } from "@repo/payments-contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { PaymentAction } from "@repo/payments-contract";
export * from "./quotes.js";
export * from "./payments.js";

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

export type PaymentSession = Pick<PaymentRequest, "checkoutId" | "amount" | "currency"> & {
  readonly id: string;
} & (
    | {
        readonly status: "open";
        /** Only the action of an open session can go to the buyer. */
        readonly action: PaymentAction;
      }
    | { readonly status: "pending" | "expired" }
    | { readonly status: "paid"; readonly paymentId: string }
  );

/** The merchant refused, and nothing was created. */
export interface PaymentRejection {
  readonly status: "rejected";
}

/** A reason to look again. A payment ID means that money may have gone back to the buyer. */
export type PaymentNotice =
  | { readonly checkoutId: string; readonly sessionId: string }
  | { readonly paymentId: string };

/** Money taken back from a paid session, whoever asked for it. */
export interface PaymentReversal {
  readonly id: string;
  readonly kind: "refund" | "dispute";
  /** Matches `RefundRequest.reference` if the refund came from there. */
  readonly reference: string | null;
  readonly amount: number;
  /** A lost dispute has `succeeded` and a won one has `failed`. */
  readonly status: PaymentRefund["status"];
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
  /** The name of the provider's module. */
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
  /** Every refund and dispute of a payment, including those made in the merchant's dashboard. */
  reversals(request: PaymentRequest, paymentId: string): Promise<readonly PaymentReversal[]>;
  /** Pass the unmodified body. A notice says what to read, never what happened. */
  verify(
    body: string,
    headers: { get(name: string): string | null },
  ): Promise<PaymentNotice | null>;
  /** How this provider wants its notices answered. By default a refused one gets a 400. */
  acknowledge?(accepted: boolean): { readonly status: number; readonly body: string };
  readonly refunds?: {
    /** Repeating the original request must return the same refund. */
    start(request: RefundRequest): Promise<PaymentRefund | PaymentRejection>;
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

export interface ProviderConnection {
  /** Reads the operator's keys, so Payments only asks for it when the environment is live. */
  readonly connect: Effect.Effect<PaymentProvider, InvalidRelease>;
}

/**
 * How Payments reaches a provider. A provider's module lists `PaymentProvider("stripe")` in
 * `provides`, with its own name. The site then chooses it with `checkout({ providers: ["stripe"] })`.
 */
export const PaymentProvider = (module: string) =>
  Context.Service<ProviderConnection>(`${module}/PaymentProvider`);
