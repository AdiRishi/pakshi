import type { OrderByCheckout, OrderQuery } from "@repo/orders-contract/site";
import type { OrderOperations, ShopBinding } from "@repo/payments-contract/api";
import type { ClientOptions } from "pakshi/server";

export type { Order, OrderStatus, OrderTerms } from "@repo/orders-contract/site";

export function orders({ path = "/order" }: { readonly path?: string } = {}) {
  return {
    id: "orders" as const,
    path,
    client(binding: ShopBinding<OrderOperations>, visitor: ClientOptions = {}) {
      return {
        get(input: OrderQuery) {
          return binding.shop("order", input, visitor);
        },
        byCheckout(input: OrderByCheckout) {
          return binding.shop("byCheckout", input, visitor);
        },
      };
    },
  };
}
