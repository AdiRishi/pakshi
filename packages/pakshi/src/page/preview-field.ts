/**
 * Import from `pakshi/react` in a page component.
 * Connect a rendered element to its field in Studio. Spread the attributes onto the
 * element, for example `<button {...previewField(page, "sections", section, "caption")}>`.
 * Pass the item itself at each list or block, so the link survives a move.
 */
export function previewField<Entry extends { readonly id: string; readonly language: string }>(
  entry: Entry,
  name: keyof Entry & string,
  ...inside: readonly (string | { readonly id: string })[]
) {
  const path = inside.map((part) => (typeof part === "string" ? part : part.id));
  return { "data-pakshi-field": JSON.stringify([entry.id, entry.language, name, ...path]) };
}
