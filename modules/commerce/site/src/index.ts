import type { CartQuery, CatalogueQuery, ClaimCart, SaveCart } from "@repo/commerce-contract/site";
import type { CommerceOperations, ShopBinding } from "@repo/payments-contract/api";
import type { ClientOptions } from "pakshi/server";

export type {
  Address,
  Cart,
  CartLine,
  Catalogue,
  CatalogueItem,
  CatalogueQuery,
  ClaimCart,
  Delivery,
  PrepareResult,
  Quote,
  QuoteLine,
  SaveCart,
  SaveResult,
} from "@repo/commerce-contract/site";

export function commerce() {
  return {
    id: "commerce" as const,
    client(binding: ShopBinding<CommerceOperations>, visitor: ClientOptions = {}) {
      return {
        catalogue(query: CatalogueQuery) {
          return binding.shop("catalogue", query, visitor);
        },
        cart(query: CartQuery) {
          return binding.shop("cart", query, visitor);
        },
        claimCart(input: ClaimCart) {
          return binding.shop("claimCart", input, visitor);
        },
        saveCart(input: SaveCart) {
          return binding.shop("saveCart", input, visitor);
        },
      };
    },
  };
}
