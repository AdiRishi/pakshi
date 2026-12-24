import type { InvalidRelease, Secrets } from "@pakshi/runtime";
import type { PaymentAction } from "@repo/payments-contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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
  /** The buyer's address, for the merchant's payment form. */
  readonly email: string;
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
    | { readonly status: "pending" }
    | {
        readonly status: "expired";
        /** Set by `expire` if the merchant can't close the session. A payment can arrive until then. */
        readonly lateUntil?: number;
      }
    | {
        readonly status: "paid";
        readonly paymentId: string;
        /** The merchant's own date for the payment in ms, if it gives one. */
        readonly paidAt?: number;
      }
  );

/** The merchant refused, and nothing was created. */
export interface PaymentRejection {
  readonly status: "rejected";
}

/** A reason to look again. A payment ID means that money may have gone back to the buyer. */
export type PaymentNotice =
  | {
      readonly sessionId: string;
      /** Lets Payments find a session whose ID it has not saved yet. */
      readonly checkoutId?: string;
    }
  | { readonly paymentId: string };

/** A message that only the merchant can read. Payments has it decrypted in a job. */
export interface EncryptedNotice {
  readonly encrypted: string;
}

/** Money taken back from a paid session, whoever asked for it. */
export interface PaymentReversal {
  readonly id: string;
  readonly kind: "refund" | "dispute";
  /** Matches `RefundRequest.reference` if the refund came from there. */
  readonly reference: string | null;
  readonly amount: number;
  /** A lost dispute has `succeeded` and a won one has `failed`. */
  readonly status: PaymentRefund["status"];
  /** The merchant's own date for a refund in ms, if it gives one. For a dispute, only the day it was lost. */
  readonly returnedAt?: number;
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

export interface KnownCheckout {
  readonly merchant: string;
  readonly sessionId: string;
  readonly presentation: PaymentPresentation;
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
  /**
   * Checks the signature of the unmodified body. The merchant waits for the answer, so this sends
   * no requests. A notice says what to read, never what happened. A genuine message is `unrelated`
   * if there is nothing to read, such as an event of another account.
   */
  verify(
    body: string,
    headers: { get(name: string): string | null },
  ): Promise<PaymentNotice | EncryptedNotice | "unrelated" | "forged">;
  /** Needed if `verify` returns encrypted notices. Null if the message is not a valid notice. */
  decrypt?(encrypted: string): Promise<PaymentNotice | null>;
  /** What the answer to an accepted message must say, if the provider reads it. */
  readonly acknowledgement?: string;
  /**
   * Fails unless the keys work and belong to `merchant`. It changes nothing at the provider. A
   * provider that can't say whose keys they are gets a checkout to compare. Its account can be
   * another one, if the operator changed the ID and left out some of the keys.
   */
  check(latest: KnownCheckout | null): Promise<void>;
  readonly refunds?: {
    /** Repeating the original request must return the same refund. */
    start(request: RefundRequest): Promise<PaymentRefund | PaymentRejection>;
  };
}

/**
 * How long a payment can still arrive for a session that the merchant can't close. Razorpay asks
 * the bank about an unanswered payment for three days. The fourth covers a buyer who comes back
 * to an open form.
 */
export const latePaymentMillis = 4 * 24 * 60 * 60 * 1000;

export function supportsPayment(
  capabilities: readonly PaymentCapability[],
  request: PaymentCapability,
): boolean {
  return capabilities.some(
    ({ currency, presentation }) =>
      currency === request.currency && presentation === request.presentation,
  );
}

export interface PaymentAccount {
  readonly adapter: PaymentProvider;
  /** Every setting that it was connected with, without the module's prefix. */
  readonly settings: readonly string[];
}

export interface ProviderConnection {
  /**
   * Reads the operator's keys, so Payments only asks for it when the environment is live. The
   * first account takes new payments. The other one still settles its own. See `connectAccounts`.
   */
  readonly connect: Effect.Effect<readonly PaymentAccount[], InvalidRelease>;
}

const older = "OLD_";

/**
 * Connects the account that takes new payments. If the operator has set `OLD_MERCHANT`, it also
 * connects the one before it, whose settings all start with `OLD_`.
 */
export const connectAccounts = Effect.fnUntraced(function* (
  { get, find }: Pick<Secrets["Service"], "get" | "find">,
  connect: (get: Secrets["Service"]["get"]) => Effect.Effect<PaymentProvider, InvalidRelease>,
) {
  const open = Effect.fnUntraced(function* (prefix: string) {
    const settings: string[] = [];
    const adapter = yield* connect((name, value, expects) => {
      settings.push(prefix + name);
      return get(prefix + name, value, expects);
    });
    return { adapter, settings };
  });
  const current = yield* open("");
  if ((yield* find(older + "MERCHANT", Schema.String, "")) === null) return [current];
  return [current, yield* open(older)];
});

/**
 * How Payments reaches a provider. A provider's module lists `PaymentProvider("stripe")` in
 * `provides`, with its own name. The site then chooses it with `checkout({ providers: ["stripe"] })`.
 */
export const PaymentProvider = (module: string) =>
  Context.Service<ProviderConnection>(`${module}/PaymentProvider`);
