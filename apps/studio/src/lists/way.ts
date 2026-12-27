import type { ListAddress } from "./address.ts";

interface Way {
  readonly address: ListAddress;
  readonly ids: readonly string[];
}
const ways = new Map<string, Way>();

/** What somebody saw of a list last, so that Back, previous and next stay in it. */
export const keepWay = (collection: string, way: Way) => ways.set(collection, way);
export const forgetWay = (collection: string) => ways.delete(collection);
export const wayOf = (collection: string) => ways.get(collection);
