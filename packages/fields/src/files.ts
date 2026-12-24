import type { Field } from "./types.js";

/** What a media field takes unless it says otherwise. Pakshi makes copies of these for pages. */
export const imageTypes = ["image/jpeg", "image/png", "image/webp"] as const;

/** The file types that a media field takes. */
export const acceptedTypes = ({ accept = imageTypes }: Extract<Field, { type: "media" }>) => accept;

/** Whether a file's type is one of these, which are written as in HTML. */
export function acceptsType(accept: readonly string[], type: string) {
  return accept.some(
    (wanted) =>
      wanted === "*/*" ||
      wanted === type ||
      (wanted.endsWith("/*") && type.startsWith(wanted.slice(0, -1))),
  );
}
