/** Clean numbers from zero up to at least the highest value, such as 0, 500, 1,000 and 1,500. */
export function ticksUpTo(highest: number, wanted = 4) {
  if (highest <= 0) return [0, 1];
  const rough = highest / wanted;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((one) => one * magnitude >= rough) ?? 10) * magnitude;
  return Array.from({ length: Math.ceil(highest / step) + 1 }, (_, at) => at * step);
}
