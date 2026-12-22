import { Effect } from "effect"
import type { GrantTarget } from "./access/grant-writer.ts"
import { reconcileAccess } from "./subscriptions/reconcile-access.ts"
import * as access from "./access/runtime.ts"
import * as subscriptions from "./subscriptions/runtime.ts"

export const sites = {
  basic: { access },
  site: { access, subscriptions },
}

const membershipWriter = access.grantWriterFor("membership")

export const reconcileMembership = (target: GrantTarget) =>
  reconcileAccess(target).pipe(Effect.provide(membershipWriter))
