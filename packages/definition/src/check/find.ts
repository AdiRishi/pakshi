export const findTwice = (all: readonly string[]) =>
  all.find((one, index) => all.indexOf(one) !== index);

/** Names that lead back to the first of them, each one to the next. */
export function findCircle(
  names: readonly string[],
  nextOf: (name: string) => readonly string[],
): readonly string[] | undefined {
  const follow = (name: string, seen: readonly string[]): readonly string[] | undefined => {
    if (seen.includes(name)) return seen.slice(seen.indexOf(name));
    for (const next of nextOf(name)) {
      const circle = follow(next, [...seen, name]);
      if (circle) return circle;
    }
    return undefined;
  };
  for (const name of names) {
    const circle = follow(name, []);
    if (circle) return circle;
  }
  return undefined;
}
