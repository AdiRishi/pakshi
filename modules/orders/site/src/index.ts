import type { OrderByCheckout, OrderQuery } from "@repo/orders-contract/site";
import type { OrderOperations } from "@repo/payments-contract/api";
import type { Connection } from "pakshi";

export type { Order, OrderStatus, OrderTerms } from "@repo/orders-contract/site";

export function orders({ path = "/order" }: { readonly path?: string } = {}) {
  return {
    id: "orders" as const,
    path,
    client(connection: Connection) {
      return {
        get(input: OrderQuery) {
          return connection.invoke<OrderOperations["order"]["result"]>("order", input);
        },
        byCheckout(input: OrderByCheckout) {
          return connection.invoke<OrderOperations["byCheckout"]["result"]>("byCheckout", input);
        },
      };
    },
  };
}
