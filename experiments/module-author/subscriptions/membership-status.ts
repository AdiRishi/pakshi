import { Effect } from "effect"
import { RecurringBilling } from "../payments/recurring.ts"
import type { Status } from "./contract.ts"

export const membershipStatus = (customer: string) =>
  RecurringBilling.use((billing) =>
    billing.coverage(customer).pipe(
      Effect.map((coverage): typeof Status.Type => {
        switch (coverage) {
          case "covered":
            return "active"
          case "lapsed":
            return "expired"
          case "missing":
            return "none"
        }
      }),
    ),
  )
