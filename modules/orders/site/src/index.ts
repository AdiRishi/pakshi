import type { Order, OrderByCheckout, OrderQuery } from "@repo/orders-contract/site";
import { defineSiteModule } from "pakshi";

export type { Order, OrderStatus, OrderTerms } from "@repo/orders-contract/site";

/**
 * Keeps an order for each sale of physical goods. `path` is the site's order page. A private link
 * opens it with the order's ID and a token in the fragment. Needs Payments.
 */
export function orders({ path = "/order" }: { readonly path?: string } = {}) {
  return defineSiteModule({
    id: "orders",
    runtime: "@pakshi/orders-runtime",
    options: { path },
    client: (connection) => ({
      /** Null unless the visitor bought it or the token comes from a link that still works. */
      get(input: OrderQuery) {
        return connection.invoke<Order | null>("get", input);
      },
      /** Null until the payment is confirmed, and for a sale without physical goods. */
      byCheckout(input: OrderByCheckout) {
        return connection.invoke<Order | null>("byCheckout", input);
      },
    }),
  });
}
