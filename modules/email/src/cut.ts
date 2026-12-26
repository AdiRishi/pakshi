/** The beginning of a text that is too long, with a sign that it goes on. */
export const cut = (text: string, most: number) =>
  // Never between the two halves of an emoji.
  text.length > most ? `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/u, "")}…` : text;
