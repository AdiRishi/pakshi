import { Context, type Effect } from "effect"

export class Access extends Context.Service<
  Access,
  {
    readonly has: (resource: string) => Effect.Effect<boolean>
  }
>()("access/Access") {}
