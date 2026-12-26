/**
 * How many of each line a buyer can have. Two lines can want the same variant with different wishes,
 * and then the first one is served first. `free` is `null` for something that never runs out.
 */
export function allot(
  lines: readonly { readonly variant: string; readonly quantity: number }[],
  free: (variant: string) => number | null,
): readonly number[] {
  const left = new Map<string, number>();
  return lines.map(({ variant, quantity }) => {
    const there = left.get(variant) ?? free(variant) ?? Infinity;
    const given = Math.min(quantity, there);
    left.set(variant, there - given);
    return given;
  });
}
