import * as Effect from "effect/Effect";

import { freeStock } from "./free.ts";

/** Lines with different wishes can share a size. The first gets its pieces first. */
export const allot = Effect.fnUntraced(function* (
  lines: readonly { readonly variant: string; readonly quantity: number }[],
  order: string | null,
) {
  const allocate = yield* freeStock(
    lines.map(({ variant }) => variant),
    order,
  );
  return lines.map(({ variant, quantity }) => allocate(variant, quantity, true));
});
