/** TEMPORARY. Goes with the ports of Commerce and Orders. */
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

type Operation<Input, Result> = { input: Input; result: Result };
type Unauthenticated = { readonly status: "forbidden" };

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

export type Shop = CommerceOperations & OrderOperations;
