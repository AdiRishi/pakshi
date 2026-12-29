import { expect, it } from "vitest";

import { joinItems } from "../../../src/saving/join-items.ts";

const [a, b, c] = [
  { id: "a", text: "Then" },
  { id: "b", text: "Now" },
  { id: "c", text: "Soon" },
];
const before = [a, b, c];
const changed = { ...b, text: "Today" };

it("keeps an edited section and its new neighbour through a reorder and a deletion", () => {
  const added = { id: "d", text: "Mine" };
  const other = { id: "e", text: "Theirs" };
  // One changes a text and adds a section behind it. The other moves the last one to the top, adds
  // one there and takes the first one out.
  expect(joinItems({ before, mine: [a, changed, added, c], theirs: [c, other, b] })).toEqual([
    c,
    other,
    changed,
    added,
  ]);
});

it("keeps a year change and a nested card edit when a colleague deletes another card", () => {
  const deep = { id: "f", year: 1904, cards: [a, b] };
  expect(
    joinItems({
      before: [deep],
      mine: [{ ...deep, year: 1905, cards: [a, changed] }],
      theirs: [{ ...deep, cards: [b] }],
    }),
  ).toEqual([{ ...deep, year: 1905, cards: [changed] }]);
});

it.each([
  ["the same text", [a, changed, c], [a, { ...b, text: "Tomorrow" }, c]],
  ["the order", [b, a, c], [a, c, b]],
  ["an item that the other took out", [a, changed, c], [a, c]],
  ["an item that they took out, and the other changed", [a, c], [a, changed, c]],
])("asks when both changed %s", (_what, mine, theirs) => {
  expect(joinItems({ before, mine, theirs })).toBeUndefined();
});
