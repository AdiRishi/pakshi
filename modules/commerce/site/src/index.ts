import type { CartQuery, CatalogueQuery, ClaimCart, SaveCart } from "@repo/commerce-contract/site";
import type { CommerceOperations } from "@repo/payments-contract/api";
import type { Connection } from "pakshi";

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
    client(connection: Connection) {
      return {
        catalogue(query: CatalogueQuery) {
          return connection.invoke<CommerceOperations["catalogue"]["result"]>("catalogue", query);
        },
        cart(query: CartQuery) {
          return connection.invoke<CommerceOperations["cart"]["result"]>("cart", query);
        },
        claimCart(input: ClaimCart) {
          return connection.invoke<CommerceOperations["claimCart"]["result"]>("claimCart", input);
        },
        saveCart(input: SaveCart) {
          return connection.invoke<CommerceOperations["saveCart"]["result"]>("saveCart", input);
        },
      };
    },
  };
}
