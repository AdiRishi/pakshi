/** TEMPORARY. Goes with the port of Commerce. */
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

type Operation<Input, Result> = { input: Input; result: Result };
type Unauthenticated = { readonly status: "forbidden" };

export type CommerceOperations = {
  prepare: Operation<Prepare, PrepareResult | Unauthenticated>;
  catalogue: Operation<CatalogueQuery, Catalogue | null>;
  cart: Operation<CartQuery, Cart | null>;
  claimCart: Operation<ClaimCart, SaveResult | Unauthenticated>;
  saveCart: Operation<SaveCart, SaveResult | Unauthenticated>;
};

export type Shop = CommerceOperations;
