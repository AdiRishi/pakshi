/** The tags that staff wrote in one line, such as "linen, summer". */
export const tagsIn = (line: string | null) => [
  ...new Set((line ?? "").split(",").flatMap((tag) => tag.trim() || [])),
];
/** Staff write "Linen" on one product and "linen" on the next. */
export const isSameTag = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();
