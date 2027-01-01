import { expect, it } from "vitest";

import { type Entry, withBack, withEntry } from "../../../src/menus/entries.ts";

const link = (id: string) => ({ id, label: null, to: null });
const entry = (id: string, ...items: readonly string[]): Entry => ({
  ...link(id),
  items: items.map(link),
});
const ids = (entries: readonly Entry[]) =>
  entries.map(({ id, items }) => [id, ...items.map((item) => item.id)].join(" > "));

it("leaves an entry where it is if it came back at another level before the undo", () => {
  const before = [entry("home"), entry("clubs", "pottery", "choir"), entry("contact")];
  const without = withEntry(before, "clubs", null);
  expect(ids(withBack(without, before, "clubs"))).toEqual([
    "home",
    "clubs > pottery > choir",
    "contact",
  ]);
  const movedOut = [...without, entry("pottery")];
  expect(ids(withBack(movedOut, before, "clubs"))).toEqual([
    "home",
    "clubs > choir",
    "contact",
    "pottery",
  ]);
  expect(withBack(movedOut, before, "pottery")).toBe(movedOut);
});
