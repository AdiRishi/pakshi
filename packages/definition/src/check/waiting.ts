import type { CollectionDefinition } from "../site/site.ts";

export const checkWaiting = (name: string, { waiting }: CollectionDefinition) =>
  waiting && !Object.keys(waiting).length
    ? [
        `The waiting of ${name} is empty, so every record would wait for staff forever. Name what is still to be done, as in waiting: { status: "New" }.`,
      ]
    : [];
