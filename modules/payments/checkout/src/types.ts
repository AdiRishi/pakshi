import type { PaymentAction } from "@pakshi/payment-service";

export type CheckoutStatus = { readonly checkoutId: string } & (
  | { readonly status: "ready"; readonly action: PaymentAction }
  | { readonly status: "pending" | "expired" | "rejected" }
  | {
      readonly status: "paid";
      readonly fulfilment: "pending" | "fulfilled";
      readonly refunded: number;
    }
);

export type CheckoutResult =
  | CheckoutStatus
  | { readonly status: "invalid" | "unsupported" | "conflict" };

export type Confirmation =
  | CheckoutResult
  | {
      readonly status: "blocked";
      readonly reason: "invalid" | "missing" | "expired" | "changed" | "unavailable" | "conflict";
    };
