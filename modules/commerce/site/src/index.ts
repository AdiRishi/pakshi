import type {
  CartQuery,
  CatalogueQuery,
  ClaimCart,
  Prepare,
  SaveCart,
} from "@repo/commerce-contract/site";
import type { CommerceOperations } from "@repo/payments-contract/api";
import type { QuoteReference } from "@repo/quotes/reference";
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

/** Names a quote again from its ID, such as one that a form sent back. */
function quote(id: string): QuoteReference {
  // SAFETY: Commerce priced this quote, which is what the type of `source` stands for.
  return { id, source: "commerce" as QuoteReference["source"] };
}

export function commerce() {
  return {
    id: "commerce" as const,
    client(connection: Connection) {
      return {
        /** Prices the cart for the current visitor. Pass a ready quote to `site.checkout.confirm`. */
        async prepare(input: Prepare) {
          const plan = await connection.invoke<CommerceOperations["prepare"]["result"]>(
            "prepare",
            input,
          );
          return plan.status === "ready"
            ? { ...plan, quote: { ...plan.quote, ...quote(plan.quote.id) } }
            : plan;
        },
        quote,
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
