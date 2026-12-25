/** What a sale opens: the IDs in each collection, sorted, or only "all". */
export interface Opens {
  readonly [collection: string]: readonly string[];
}

/** The same access always has the same form, so that two sales can be compared. */
export const opensOf = (written: { readonly [collection: string]: string | readonly string[] }) =>
  Object.fromEntries(
    Object.entries(written)
      .map(([collection, ids]) => {
        const all = [...new Set([ids].flat())].toSorted();
        return [collection, all.includes("all") ? ["all"] : all] as const;
      })
      .toSorted(([one], [other]) => (one < other ? -1 : 1)),
  ) satisfies Opens;

/** Whether `one` opens everything that `other` does. No access is covered by any. */
export const covers = (one: Opens | null, other: Opens | null) =>
  Object.entries(other ?? {}).every(([collection, ids]) => {
    const own = one?.[collection] ?? [];
    return own.includes("all") || ids.every((id) => own.includes(id));
  });

export const sharesCollection = (one: Opens | null, other: Opens | null) =>
  Object.keys(one ?? {}).some((collection) => other?.[collection] !== undefined);
