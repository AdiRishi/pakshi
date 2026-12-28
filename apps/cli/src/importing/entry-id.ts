import { createHmac } from "node:crypto";

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

export type ImportName = string | readonly (readonly [column: string, value: string])[];

/** An explicit ID can include an address joined to other values by an earlier import. */
export const isPrivateName = (name: string) => name.includes("@");

/**
 * The ID of what a file becomes, which is the same at every import into this site. A name can be the
 * address of a person, so nobody can test one against an ID without the `key` of the site.
 */
export function entryIdOf(key: string, collection: string, name: ImportName) {
  const identity =
    typeof name === "string" ? `${collection}/${name}` : JSON.stringify([collection, name]);
  const hash = createHmac("sha256", key).update(identity).digest("hex");
  // Version 8 is for IDs that somebody makes in a way of their own.
  const parts = [hash.slice(0, 8), hash.slice(8, 12), `8${hash.slice(13, 16)}`];
  return [...parts, `a${hash.slice(17, 20)}`, hash.slice(20, 32)].join("-");
}

/** What a reference points at: a file of an import by its name, or an entry of staff by its ID. */
export const referredId = (key: string, collection: string, name: string) =>
  uuid.test(name) ? name : entryIdOf(key, collection, name);
