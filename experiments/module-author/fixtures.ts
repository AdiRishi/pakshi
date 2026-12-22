import { Effect, Layer } from "effect"
import { GrantStore } from "./access/runtime.ts"
import { Customer } from "./identity.ts"

export const storage = Layer.sync(GrantStore, () => {
  const sources = new Map<string, Set<string>>()
  return GrantStore.of({
    set: ({ customer, resource, source }, active) =>
      Effect.sync(() => {
        const key = JSON.stringify([customer, resource])
        const grants = sources.get(key) ?? new Set<string>()
        if (active) grants.add(source)
        else grants.delete(source)
        sources.set(key, grants)
      }),
    has: ({ customer, resource }) =>
      Effect.sync(() =>
        Boolean(sources.get(JSON.stringify([customer, resource]))?.size),
      ),
  })
})

export const purchase = GrantStore.use((grants) =>
  grants.set(
    {
      customer: "priya",
      resource: "course-recording",
      source: "order-42",
    },
    true,
  ),
)

export const forCustomer = (id: string) =>
  Effect.provideService(Customer, { id })
