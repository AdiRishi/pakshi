import type { Invocation, JobError, Statement } from "@pakshi/runtime";
import type { RefundHistory } from "@repo/payments-contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { RefundBalance, RefundHistory } from "@repo/payments-contract";

export interface Sale {
  /** Whose dashboard shows the payment. Null if gift credit covered the sale. */
  readonly account: { readonly provider: string; readonly merchant: string } | null;
  readonly balance: RefundHistory;
  /** Whether the buyer has what they paid for. A failed delivery waits for staff to try again. */
  readonly delivery: "pending" | "failed" | "done";
  /** The modules that deliver this sale. It waits while one of them is switched off. */
  readonly needs: readonly string[];
}

/** What another module can show about a payment. */
export class Payments extends Context.Service<
  Payments,
  {
    /** The paid sales among these, by checkout ID. */
    readonly sales: (
      checkoutIds: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, Sale>, Error>;
    /** For the batch that adds stock. Payments then tries the sales that wait for goods again. */
    readonly stocked: Effect.Effect<Statement, JobError, Invocation>;
  }
>()("payments/Payments") {}
