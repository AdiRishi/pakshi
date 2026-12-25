/**
 * Clean numbers from the lowest to the highest value, such as 0, 500, 1,000 and 1,500. Zero is always
 * among them, so that a line doesn't look steeper than it is.
 */
export function ticksAround(values: readonly number[], wanted = 4) {
  const lowest = Math.min(0, ...values);
  const highest = Math.max(0, ...values);
  if (lowest === highest) return [0, 1];
  const rough = (highest - lowest) / wanted;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((one) => one * magnitude >= rough) ?? 10) * magnitude;
  const first = Math.floor(lowest / step);
  return Array.from(
    { length: Math.ceil(highest / step) - first + 1 },
    (_, at) => (first + at) * step,
  );
}
