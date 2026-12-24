import type * as Payments from "@repo/payments-contract/site";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
type Sale = { readonly checkoutId: string };

/** The staff operations of the Payments module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  list: Declares<Payments.PaymentList, Payments.PaymentPage>;
  get: Declares<Sale, Payments.PaymentDetail | null>;
  /** Compares the payment with the provider's record of it. */
  reconcile: Declares<Sale, Payments.Reconciliation>;
  /** Use the `nextKey` that staff saw, so a repeat cannot refund twice. */
  refund: Declares<Payments.RefundInput, Payments.RefundResult>;
  /** Settles by hand what the provider has not answered about for a day. */
  settle: Declares<Payments.SettleInput, Payments.SettleResult>;
  /** Tries a delivery that failed for good again. */
  deliver: Declares<Sale, { readonly started: boolean }>;
};
