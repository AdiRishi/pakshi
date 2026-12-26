import * as Effect from "effect/Effect";

import { freeStock } from "./free.ts";

/** Lines with different wishes can share a size. The first gets its pieces first. */
export const allot = Effect.fnUntraced(function* (
  lines: readonly { readonly variant: string; readonly quantity: number }[],
  order: string | null,
) {
  const { free, comesOn } = yield* freeStock(
    lines.map(({ variant }) => variant),
    order,
  );
  const used = new Map<string, number>();
  return lines.map(({ variant, quantity }) => {
    const before = used.get(variant) ?? 0;
    const given = Math.min(quantity, (free(variant) ?? Infinity) - before);
    used.set(variant, before + given);
    return { given, comesOn: given ? comesOn(variant, before + given) : null };
  });
});
