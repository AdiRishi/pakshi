import { Context, type Effect } from "effect"

export type GrantTarget = { customer: string; resource: string }

export class GrantWriter extends Context.Service<
  GrantWriter,
  {
    readonly set: (
      input: GrantTarget & { active: boolean },
    ) => Effect.Effect<void>
  }
>()("access/GrantWriter") {}
