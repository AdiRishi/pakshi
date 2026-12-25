import type { CollectionDefinition } from "../site/site.ts";

export const checkTodo = (name: string, { todo }: CollectionDefinition) =>
  todo && !Object.keys(todo).length
    ? [
        `The todo of ${name} is empty, so staff would have something to do with every record forever. Name what is still to be done, as in todo: { status: "New" }.`,
      ]
    : [];
