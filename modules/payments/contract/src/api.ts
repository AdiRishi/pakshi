/** TEMPORARY. Goes with the ports of Commerce, Orders, Access and Subscriptions. */
import type {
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
import type { Membership } from "@repo/subscriptions-contract/site";

type Operation<Input, Result> = { input: Input; result: Result };
type Unauthenticated = { readonly status: "forbidden" };
export type Pass = Omit<Membership, "customerId">;

export type AccessProblem = { readonly resource: string; readonly checkoutId?: string };

export type CommerceOperations = {
  prepare: Operation<Prepare, PrepareResult | Unauthenticated>;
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

export type Shop = CommerceOperations & OrderOperations & AccessOperations & SubscriptionOperations;
