import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { Call } from "./calls/call.ts";

export type BusinessEvent =
  | { readonly kind: "form.submitted"; readonly form: string; readonly submission: string }
  | { readonly kind: "checkout"; readonly order: string }
  | {
      readonly kind: "order.paid";
      readonly order: string;
      readonly amount: number;
      readonly currency: string;
      readonly at: number;
    }
  | { readonly kind: "account.signed_in"; readonly account: string }
  | { readonly kind: "account.signed_out" };

export const Measurements = Context.Reference<
  (event: BusinessEvent) => Effect.Effect<void, never, Call>
>("@repo/module/Measurements", { defaultValue: () => () => Effect.void });

/** Visits can save a fact in this transaction. Only a committed fact may leave the site. */
export const measure = Effect.fnUntraced(function* (event: BusinessEvent) {
  yield* (yield* Measurements)(event);
});
