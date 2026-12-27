import type { Selected } from "@repo/ui";

interface Row {
  readonly id: string;
  readonly revision: number | string;
}

export interface ListPage<Item> {
  readonly items: readonly Item[];
  readonly nextCursor: string | null;
  readonly seen: string | null;
  readonly total: number | null;
}

/** Resolve the whole selection before starting any work. A stale page requires a fresh review. */
export async function readSelected<Item extends Row>(
  { selection, seen, total, revisions, count }: Selected,
  read: (page: {
    cursor: string | null;
    limit: number;
    total: true;
    ids?: readonly string[];
  }) => Promise<ListPage<Item>>,
) {
  const matching = selection.kind === "matching";
  if (matching && !seen) return;
  // Explicit IDs have their own revisions. Their first read also pins the subset for later pages.
  let snapshot = matching ? seen : null;
  const except = new Set(matching ? selection.except : []);
  const selected = new Map<string, Item>();
  let cursor: string | null = null;
  do {
    const page = await read({
      cursor,
      limit: 100,
      total: true,
      ...(!matching && { ids: selection.ids }),
    });
    snapshot ??= page.seen;
    if (!snapshot || page.seen !== snapshot || page.total !== (matching ? total : count)) return;
    for (const row of page.items) {
      if (except.has(row.id)) continue;
      if (!matching && row.revision !== revisions.get(row.id)) return;
      if (selected.has(row.id) || selected.size === count) return;
      selected.set(row.id, row);
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  if (selected.size === count) return [...selected.values()];
}
