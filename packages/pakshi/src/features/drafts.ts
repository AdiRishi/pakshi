import type { Scope } from "../scope.ts";
import type { Method } from "./commerce-calls.ts";

export interface Drafts {
  /** Unplaced staff orders, including those waiting for payment. */
  readonly list: Method<"orders.drafts">;
  /** Published variants and delivery methods in the buyer's market. */
  readonly choices: Method<"orders.draft_choices">;
  /** The saved quote and the expiry of its stock hold, in milliseconds since 1970. */
  readonly get: Method<"orders.draft">;
  /**
   * Use a new UUID and revision 0 to start. Pass the returned revision to edit.
   * For an online deposit use minor units in the market currency, or null for full payment.
   */
  readonly save: Method<"orders.save_draft">;
  /** Show the saved and current totals before confirming a changed quote. */
  readonly review: Method<"orders.review_draft">;
  /** Pass the confirmation from review to send one payment link or place a cash or free order. */
  readonly submit: Method<"orders.submit_draft">;
  /** Withdraw an unpaid link and release the items. */
  readonly cancel: Method<"orders.cancel_draft">;
}

export const draftsClient = ({ ask }: Scope): Drafts => ({
  list: (input) => ask("orders.drafts", input),
  choices: (input) => ask("orders.draft_choices", input),
  get: (input) => ask("orders.draft", input),
  save: (input) => ask("orders.save_draft", input),
  review: (input) => ask("orders.review_draft", input),
  submit: (input) => ask("orders.submit_draft", input),
  cancel: (input) => ask("orders.cancel_draft", input),
});
