import type { Json } from "@repo/definition/wire";

import { type Item, readItems, type Values } from "../fields/values.ts";
import { isSame } from "./merge.ts";

/** What two people made of the same value, and how it was before. */
interface Three<Value> {
  readonly before: Value;
  readonly mine: Value;
  readonly theirs: Value;
}

const idsOf = (items: readonly Item[]) => items.map(({ id }) => id);
const isItems = (value: Json | undefined): value is readonly Item[] =>
  Array.isArray(value) && value.length > 0 && readItems(value).length === value.length;

/** One value of an item, or `undefined` if both changed it and not to the same. */
function joinValue({ before, mine, theirs }: Three<Json | undefined>) {
  if (isSame(mine, theirs) || isSame(theirs, before)) return { value: mine };
  if (isSame(mine, before)) return { value: theirs };
  if (![mine, theirs].every((one) => isItems(one))) return undefined;
  const value = joinItems({ before: before ?? [], mine: mine ?? [], theirs: theirs ?? [] });
  return value && { value };
}

function joinItem({ before, mine, theirs }: Three<Values>): Values | undefined {
  const joined: Record<string, Json> = {};
  for (const name of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const one = joinValue({ before: before[name], mine: mine[name], theirs: theirs[name] });
    if (!one) return undefined;
    if (one.value !== undefined) joined[name] = one.value;
  }
  return joined;
}

/** Puts items that only one of the two has behind the one that they followed there. */
function withThose(ids: readonly string[], others: readonly string[], wanted: ReadonlySet<string>) {
  const all = [...ids];
  for (const [index, id] of others.entries()) {
    if (all.includes(id) || !wanted.has(id)) continue;
    const behind = others.slice(0, index).findLast((one) => all.includes(one));
    all.splice(behind === undefined ? 0 : all.indexOf(behind) + 1, 0, id);
  }
  return all;
}

/**
 * Joins what two people did to the same list. What either added is there, what one took out is gone,
 * and the order is the one of whoever moved something. `undefined` if they contradict each other:
 * both changed the same value of an item, both moved items, or one changed what the other took out.
 */
export function joinItems(lists: Three<Json>): readonly Item[] | undefined {
  const [before, mine, theirs] = [lists.before, lists.mine, lists.theirs].map(readItems);
  if (!before || !mine || !theirs) return undefined;
  const find = (items: readonly Item[], id: string) => items.find((one) => one.id === id);

  const joined = new Map<string, Values>();
  for (const id of new Set([...idsOf(theirs), ...idsOf(mine)])) {
    const [was, own, other] = [find(before, id), find(mine, id), find(theirs, id)];
    if (own && other) {
      const item = joinItem({ before: was ?? {}, mine: own, theirs: other });
      if (!item) return undefined;
      joined.set(id, item);
      continue;
    }
    const left = own ?? other;
    if (!left) continue;
    if (!was) joined.set(id, left);
    else if (!isSame(left, was)) return undefined;
  }

  const inAll = new Set(idsOf(before).filter((id) => find(mine, id) && find(theirs, id)));
  const [old, own, other] = [before, mine, theirs].map((items) =>
    idsOf(items).filter((id) => inAll.has(id)),
  );
  const [isMoved, isMovedByThem] = [!isSame(own, old), !isSame(other, old)];
  if (isMoved && isMovedByThem && !isSame(own, other)) return undefined;
  const [first, second] = isMovedByThem ? [theirs, mine] : [mine, theirs];
  const kept = idsOf(first).filter((id) => joined.has(id));
  const order = withThose(kept, idsOf(second), new Set(joined.keys()));
  return order.map((id) => ({ ...joined.get(id), id }));
}
