import type { CollectionDefinition } from "../site/site.ts";

export function checkTodo(name: string, { todo, fields }: CollectionDefinition) {
  if (!todo) return [];
  if (!Object.keys(todo).length)
    return [
      `The todo of ${name} is empty, so staff would have something to do with every record forever. Name what is still to be done, as in todo: { status: "New" }.`,
    ];
  // Studio opens the list with this filter, and says its value on the first page.
  return Object.keys(todo).flatMap((field) => {
    const named = fields[field];
    return named && "staff" in named && named.staff === "hidden"
      ? [
          `The todo of ${name} names ${field}, which staff can't see, so they couldn't find what waits. Name a field that they see.`,
        ]
      : [];
  });
}
