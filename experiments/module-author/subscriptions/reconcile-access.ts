import { Effect } from "effect"
import { GrantWriter, type GrantTarget } from "../access/grant-writer.ts"
import { membershipStatus } from "./membership-status.ts"

export const reconcileAccess = Effect.fn("Subscriptions.reconcileAccess")(
  function* ({ customer, resource }: GrantTarget) {
    const status = yield* membershipStatus(customer)
    const writer = yield* GrantWriter
    yield* writer.set({ customer, resource, active: status === "active" })
  },
)
