import type { Pass } from "@repo/subscriptions-contract/site";
import { defineSiteModule } from "pakshi";

export type { Pass } from "@repo/subscriptions-contract/site";

/** Keeps the passes that visitors buy. Needs Access, Customers and Auth. */
export function subscriptions() {
  return defineSiteModule({
    id: "subscriptions",
    runtime: "@pakshi/subscriptions-runtime",
    options: {},
    client: (connection) => ({
      /** Every pass of the signed-in visitor, including those that have ended. */
      list() {
        return connection.invoke<Pass[]>("list", null);
      },
      /** Stops renewals and keeps what is paid. Returns false if the visitor has no such pass. */
      cancelAtPeriodEnd(agreementId: string) {
        return connection.invoke<boolean>("cancelAtPeriodEnd", agreementId);
      },
    }),
  });
}
