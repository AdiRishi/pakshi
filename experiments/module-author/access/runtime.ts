import { Context, Effect, Layer } from "effect"
import { Customer } from "../identity.ts"
import { api } from "./contract.ts"
import { GrantWriter, type GrantTarget } from "./grant-writer.ts"
import { Access } from "./services.ts"

export { api }

type Grant = GrantTarget & { source: string }

export class GrantStore extends Context.Service<
  GrantStore,
  {
    readonly set: (grant: Grant, active: boolean) => Effect.Effect<void>
    readonly has: (target: GrantTarget) => Effect.Effect<boolean>
  }
>()("access/GrantStore") {}

export const grantWriterFor = (source: string) =>
  Layer.effect(
    GrantWriter,
    Effect.map(GrantStore, (grants) =>
      GrantWriter.of({
        set: ({ customer, resource, active }) =>
          grants.set({ customer, resource, source }, active),
      }),
    ),
  )

export const accessLayer = Layer.effect(
  Access,
  Effect.gen(function* () {
    const customer = yield* Customer
    const grants = yield* GrantStore
    return Access.of({
      has: (resource) => grants.has({ customer: customer.id, resource }),
    })
  }),
)

export const handlers = api
  .toLayer({
    has: (resource) => Access.use((access) => access.has(resource)),
  })
  .pipe(Layer.provide(accessLayer))
