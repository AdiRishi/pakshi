import { createHash } from "node:crypto";

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

/** The ID of what a file becomes, which is the same at every import. */
export function entryIdOf(collection: string, name: string) {
  const hash = createHash("sha256").update(`${collection}/${name}`).digest("hex");
  // Version 8 is for IDs that somebody makes in a way of their own.
  const parts = [hash.slice(0, 8), hash.slice(8, 12), `8${hash.slice(13, 16)}`];
  return [...parts, `a${hash.slice(17, 20)}`, hash.slice(20, 32)].join("-");
}

/** What a reference points at: a file of an import by its name, or an entry of staff by its ID. */
export const referredId = (collection: string, name: string) =>
  uuid.test(name) ? name : entryIdOf(collection, name);
