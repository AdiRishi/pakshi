/** What `useQuery` shows on this page, and how to read it again. */
export const readers = new Set<() => Promise<void>>();

/** Shows the same data as the server has now, wherever a component asked for it. */
export const readAgain = () => Promise.all([...readers].map((read) => read()));
