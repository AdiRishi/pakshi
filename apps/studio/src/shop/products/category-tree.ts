import type { Values } from "../../fields/values.ts";

interface Listed {
  readonly id: string;
  readonly title: string;
  readonly values: Values;
}

/** Categories in the order of the menu, each followed by those inside of it, and how deep each is. */
export function asTree<Row extends Listed>(rows: readonly Row[]) {
  const known = new Set(rows.map(({ id }) => id));
  const aboveOf = ({ values: { parentId } }: Row) =>
    typeof parentId === "string" && known.has(parentId) ? parentId : null;
  const placeOf = ({ values: { position } }: Row) =>
    typeof position === "number" ? position : Infinity;
  const inOrder = rows.toSorted(
    (one, other) => placeOf(one) - placeOf(other) || one.title.localeCompare(other.title),
  );
  const inside = Map.groupBy(inOrder, aboveOf);
  const depths = new Map<string, number>();
  const add = (row: Row, depth: number): readonly Row[] => {
    if (depths.has(row.id)) return [];
    depths.set(row.id, depth);
    return [row, ...(inside.get(row.id) ?? []).flatMap((one) => add(one, depth + 1))];
  };
  // Two drafts can be inside of each other, and then neither has one above it.
  const arranged = [...(inside.get(null) ?? []), ...inOrder].flatMap((row) => add(row, 0));
  return { rows: arranged, depthOf: ({ id }: Row) => depths.get(id) ?? 0 };
}
