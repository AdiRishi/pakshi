/** What the Runtime does in one batch. A longer one would keep visitors waiting for the database. */
const mostTogether = 50;
/** Long texts make a group smaller, because D1 takes a batch as one message. */
const mostCharacters = 1_000_000;

/** Divides what is on its way to the Runtime, so that each request has as much as it can take. */
export function inGroups<Item>(
  items: readonly Item[],
  messageOf: (item: Item) => object,
): readonly (readonly Item[])[] {
  const groups: Item[][] = [];
  let characters = Infinity;
  for (const item of items) {
    const own = JSON.stringify(messageOf(item)).length;
    const open = groups.at(-1);
    if (open && open.length < mostTogether && characters + own <= mostCharacters) {
      open.push(item);
      characters += own;
    } else {
      groups.push([item]);
      characters = own;
    }
  }
  return groups;
}
