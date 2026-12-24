import type { SubscriptionOperations } from "@repo/payments-contract/api";
import type { Connection } from "pakshi";

export type { Pass } from "@repo/payments-contract/api";

export function subscriptions() {
  return {
    id: "subscriptions" as const,
    client(connection: Connection) {
      return {
        list() {
          return connection.invoke<SubscriptionOperations["subscriptions"]["result"]>(
            "subscriptions",
            null,
          );
        },
        cancelAtPeriodEnd(agreementId: string) {
          return connection.invoke<SubscriptionOperations["stopRenewals"]["result"]>(
            "stopRenewals",
            agreementId,
          );
        },
      };
    },
  };
}
