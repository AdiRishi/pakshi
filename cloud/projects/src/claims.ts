import * as Effect from "effect/Effect";

import { readObject, writeObject } from "./account/bucket.ts";

// Which names are used. This is in the bucket, because everybody sees a change of an object at
// once, and only one of two writers can make a new one. The key-value store of the edge has neither.

const nothing = new Uint8Array();

const nameKey = (name: string) => `used-names/${name}`;
/** From now on nobody gets this name, because jobs and runs that still have it can come for months. */
export const useUpName = (name: string) => writeObject(nameKey(name), nothing);
export const isUsedUp = (name: string) =>
  Effect.map(readObject(nameKey(name)), (found) => found !== null);
