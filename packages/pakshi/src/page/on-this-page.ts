/** What `useQuery` shows on this page, and how to read it again. Each says whether that worked. */
export const readers = new Set<() => Promise<boolean>>();

/** Shows the same data as the server has now, wherever a component asked for it. `false` if some didn't come. */
export const readAgain = async () =>
  (await Promise.all([...readers].map((read) => read()))).every(Boolean);
