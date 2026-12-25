/** A moment as commands print it, in UTC. */
export const day = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ");
