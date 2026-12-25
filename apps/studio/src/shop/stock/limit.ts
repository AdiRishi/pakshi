/** What some shops call nearly gone. */
export const limits = [0, 1, 2, 3, 5, 10, 20];
const usualLimit = 3;
const limitKey = "pakshi.studio.low-stock";

export function readLimit() {
  const kept = Number(localStorage.getItem(limitKey) ?? usualLimit);
  return limits.includes(kept) ? kept : usualLimit;
}

export const keepLimit = (limit: string) => localStorage.setItem(limitKey, limit);
