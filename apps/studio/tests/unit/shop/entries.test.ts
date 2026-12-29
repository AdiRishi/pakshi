import { StaffRefusal } from "@repo/staff-client";
import { expect, it } from "vitest";

import { filledIn, saveEntries, typeEntry, type Entries } from "../../../src/shop/stock/entries.ts";

/** A shelf that applies each key once, like the shop, and can lose its answer. */
function openShelf() {
  const units = new Map<string, number>();
  const applied = new Map<string, number>();
  let loses: string | undefined;
  return {
    units,
    loseAnswerFor: (item: string) => {
      loses = item;
    },
    send: async ({ item, units: more, once }: { item: string; units: number; once: string }) => {
      const before = applied.get(once);
      if (before !== undefined && before !== more)
        throw new StaffRefusal({
          _tag: "Refusal",
          code: "condition",
          message: "Saved with other numbers.",
        });
      if (before === undefined) {
        applied.set(once, more);
        units.set(item, (units.get(item) ?? 0) + more);
      }
      if (loses === item) {
        loses = undefined;
        throw new TypeError("Failed to fetch");
      }
    },
    wasRecorded: async ({ once }: { once: string }) => applied.has(once),
  };
}
const type = (entries: Entries, item: string, units: number | null): Entries => ({
  ...entries,
  [item]: typeEntry(entries[item], units, 0),
});
const box = type(type(type({}, "shirt", 5), "scarf", 2), "hat", 3);

it("adds each delivery once when the answer to one of them gets lost", async () => {
  const shelf = openShelf();
  shelf.loseAnswerFor("scarf");
  const written = filledIn("received", box);
  const first = await saveEntries(written, shelf);
  expect(first).toMatchObject({ done: ["shirt"], refused: [], stopped: { name: "TypeError" } });
  const rest = written.filter(({ item }) => !first.done.includes(item));
  expect(await saveEntries(rest, shelf)).toEqual({ done: ["scarf", "hat"], refused: [] });
  expect(Object.fromEntries(shelf.units)).toEqual({ shirt: 5, scarf: 2, hat: 3 });
});

it("names a number that was saved already when somebody has typed another one since", async () => {
  const shelf = openShelf();
  shelf.loseAnswerFor("scarf");
  await saveEntries(filledIn("received", box), shelf);
  const { refused } = await saveEntries(filledIn("received", type(box, "scarf", 9)), shelf);
  expect(refused).toMatchObject([{ item: "scarf", isRecorded: true }]);
  expect(shelf.units.get("scarf")).toBe(2);
});

it("saves the other numbers when a colleague has counted one of the items", async () => {
  const shelf = openShelf();
  const { done, refused } = await saveEntries(filledIn("count", box), {
    ...shelf,
    send: async (entry) => {
      if (entry.item === "shirt")
        throw new StaffRefusal({
          _tag: "Refusal",
          code: "condition",
          message: "Somebody counted it.",
        });
      await shelf.send(entry);
    },
  });
  expect(done).toEqual(["scarf", "hat"]);
  expect(refused).toEqual([{ item: "shirt", message: "Somebody counted it.", isRecorded: false }]);
});

it("takes a count of zero for an answer, and an empty field or no delivery for none", () => {
  const entries = type(type({}, "shirt", 0), "scarf", null);
  expect(filledIn("count", entries)).toMatchObject([{ item: "shirt", units: 0 }]);
  expect(filledIn("received", entries)).toEqual([]);
});
