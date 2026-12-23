import type { SubscriptionOperations, ShopBinding } from "@repo/payments-contract/api";
import type { ClientOptions } from "pakshi/server";

export type { Pass } from "@repo/payments-contract/api";

export function subscriptions() {
  return {
    id: "subscriptions" as const,
    client(binding: ShopBinding<SubscriptionOperations>, visitor: ClientOptions = {}) {
      return {
        list() {
          return binding.shop("subscriptions", null, visitor);
        },
        cancelAtPeriodEnd(agreementId: string) {
          return binding.shop("stopRenewals", agreementId, visitor);
        },
      };
    },
  };
}
