import type { CheckoutResult, CheckoutStatus } from "@repo/checkout/types";
import type {
  AcceptResult,
  Cart,
  CartQuery,
  Catalogue,
  CatalogueQuery,
  ClaimCart,
  Prepare,
  PrepareResult,
  SaveCart,
  SaveResult,
} from "@repo/commerce-contract/site";
import type { Order, OrderByCheckout, OrderQuery } from "@repo/orders-contract/site";
import type { AccessProblem, Confirm, Recovery, Start } from "@repo/payments-contract/site";
import type { Membership } from "@repo/subscriptions-contract/site";

export type { CheckoutResult, CheckoutStatus } from "@repo/checkout/types";

type Operation<Input, Result> = { input: Input; result: Result };
type Unauthenticated = { readonly status: "forbidden" };
export type Confirmation =
  | CheckoutResult
  | Unauthenticated
  | { readonly status: "blocked"; readonly reason: Exclude<AcceptResult["status"], "accepted"> };
export type Pass = Omit<Membership, "customerId">;

export type CheckoutOperations = {
  start: Operation<Start, CheckoutResult | Unauthenticated>;
  status: Operation<string, CheckoutStatus | null>;
  recover: Operation<Recovery, CheckoutStatus | null>;
  cancel: Operation<Recovery, CheckoutStatus | null>;
  prepare: Operation<Prepare, PrepareResult | Unauthenticated>;
  confirm: Operation<Confirm, Confirmation>;
};

export type CommerceOperations = {
  catalogue: Operation<CatalogueQuery, Catalogue | null>;
  cart: Operation<CartQuery, Cart | null>;
  claimCart: Operation<ClaimCart, SaveResult | Unauthenticated>;
  saveCart: Operation<SaveCart, SaveResult | Unauthenticated>;
};

export type OrderOperations = {
  order: Operation<OrderQuery, Order | null>;
  byCheckout: Operation<OrderByCheckout, Order | null>;
};

export type AccessOperations = {
  resources: Operation<readonly string[] | null, readonly string[]>;
  reportProblem: Operation<
    AccessProblem,
    | Unauthenticated
    | { readonly status: "invalid" }
    | { readonly status: "reported"; readonly reference: string; readonly expiresAt: number }
  >;
};

export type SubscriptionOperations = {
  subscriptions: Operation<null, readonly Pass[]>;
  stopRenewals: Operation<string, boolean>;
};

export type Shop = CheckoutOperations &
  CommerceOperations &
  OrderOperations &
  AccessOperations &
  SubscriptionOperations;

export interface Visitor {
  readonly guest?: string | undefined;
  readonly cookie?: string | undefined;
}

export interface ShopBinding<Operations extends Record<string, Operation<unknown, unknown>>> {
  shop<K extends keyof Operations>(
    operation: K,
    input: Operations[K]["input"],
    visitor: Visitor,
  ): Promise<Operations[K]["result"]>;
}
