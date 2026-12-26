import type { Reader } from "@repo/definition/texts";
import type { EmailPart } from "@repo/definition/wire";
import type { Call } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

/** An order of the shop and the payment for it. */
export interface Sold {
  /** The ID of the order. */
  readonly goods: string;
  readonly payment: string;
}

type Statements = Effect.Effect<readonly Statement<object>[], SqlError, Call>;

/**
 * What the shop does with its goods when something happens to their payment, which `sell` opens. The
 * shop keeps them and hands them over, and the engine does everything about the money. Each of these
 * gives statements for the transaction that changes the payment.
 */
export interface GoodsKeeper {
  /**
   * Keeps them for the buyer until a time, also after an earlier time ran out. They must fail
   * with a guard from `refuseIf` if somebody else has them by now.
   */
  readonly keep: (sold: Sold, until: number) => Statements;
  /** The buyer has paid, and the bank takes its time. They are still kept. */
  readonly expect: (sold: Sold) => Statements;
  /** The money is there, so they belong to the buyer. It fails like `keep`. */
  readonly deliver: (sold: Sold, paidAt: number) => Statements;
  /** Nobody pays for them any more. */
  readonly release: (sold: Sold) => Statements;
  /** The whole sale is cancelled after it was paid. The engine gives the money back. */
  readonly cancel: (sold: Sold) => Statements;
  /** What the receipt says of them below the amounts, such as where they go. */
  readonly receipt: (
    sold: Sold,
    reader: Reader,
  ) => Effect.Effect<readonly EmailPart[], SqlError, Call>;
}

const nothing = () => Effect.succeed([]);

export const Goods = Context.Reference<GoodsKeeper>("@repo/payments/Goods", {
  defaultValue: () => ({
    keep: nothing,
    expect: nothing,
    deliver: nothing,
    release: nothing,
    cancel: nothing,
    receipt: nothing,
  }),
});

/** What the shop sells with a payment, or `null` if the engine delivers what it pays for itself. */
export const soldBy = ({ id, goods }: { readonly id: string; readonly goods: string | null }) =>
  goods === null ? null : { goods, payment: id };
