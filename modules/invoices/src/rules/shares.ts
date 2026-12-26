/** `whole * some / all`, rounded half up. All of it for all of them, so nothing is ever left over. */
export function partOf(whole: number, some: number, all: number) {
  if (some >= all) return whole;
  const divisor = BigInt(all);
  return Number((BigInt(whole) * BigInt(some) * 2n + divisor) / (divisor * 2n));
}

/** Shares `whole` between weights that add up to more than nothing. The shares add up to `whole`. */
export function shares(whole: number, weights: readonly number[]) {
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  let before = 0;
  return weights.map((weight) => {
    const share = partOf(whole, before + weight, all) - partOf(whole, before, all);
    before += weight;
    return share;
  });
}
