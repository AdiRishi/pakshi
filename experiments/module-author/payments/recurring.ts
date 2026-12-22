import { Context, type Effect } from "effect"

export class RecurringBilling extends Context.Service<
  RecurringBilling,
  {
    readonly coverage: (
      customer: string,
    ) => Effect.Effect<"covered" | "lapsed" | "missing">
  }
>()("payments/RecurringBilling") {}
