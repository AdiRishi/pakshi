/** Returns the matching option, or `undefined` if the saved value is absent or no longer offered. */
export function currentOption<const T extends string>(
  options: readonly T[],
  saved: string | null | undefined,
): T | undefined {
  return options.find((option) => option === saved);
}
