import type {
  Cart,
  CartQuery,
  Catalogue,
  CatalogueQuery,
  ClaimCart,
  Forbidden,
  Prepare,
  PrepareResult,
  SaveCart,
  SaveResult,
} from "@repo/commerce-contract/site";
import type { QuoteReference } from "@repo/quotes/reference";
import { defineSiteModule } from "pakshi";

export type {
  Address,
  Cart,
  CartLine,
  Catalogue,
  CatalogueProduct,
  CatalogueQuery,
  CatalogueVariant,
  ClaimCart,
  Contact,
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

export interface CommerceOptions {
  /**
   * The groups of customers that a price list can be for, such as `{ trade: "Trade buyers" }`. The
   * key is what a member can open in Access, through a pass or because staff gave it to them.
   */
  readonly groups?: Readonly<Record<string, string>>;
}

/** Products, stock, gift cards and carts. Needs Payments and Orders, and Access for `groups`. */
export function commerce({ groups = {} }: CommerceOptions = {}) {
  return defineSiteModule({
    id: "commerce",
    runtime: "@pakshi/commerce-runtime",
    options: { groups: { ...groups } },
    client: (connection) => ({
      /** Prices the cart for the current visitor. Pass a ready quote to `site.checkout.confirm`. */
      async prepare(input: Prepare) {
        const plan = await connection.invoke<PrepareResult | Forbidden>("prepare", input);
        return plan.status === "ready"
          ? { ...plan, quote: { ...plan.quote, ...quote(plan.quote.id) } }
          : plan;
      },
      quote,
      catalogue(query: CatalogueQuery) {
        return connection.invoke<Catalogue | null>("catalogue", query);
      },
      cart(query: CartQuery) {
        return connection.invoke<Cart | null>("cart", query);
      },
      claimCart(input: ClaimCart) {
        return connection.invoke<SaveResult | Forbidden>("claimCart", input);
      },
      saveCart(input: SaveCart) {
        return connection.invoke<SaveResult | Forbidden>("saveCart", input);
      },
    }),
  });
}
