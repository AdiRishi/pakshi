import { expect, it } from "vitest";

import {
  batchesOf,
  changesIn,
  soldMeanwhile,
  startFrom,
  typeCount,
  unfinished,
  type Counts,
} from "../../../src/shop/stock/counting.ts";

const small = { product: "jumper", variant: "S", onShelf: 2, revision: 1, isCounted: true };
const medium = { product: "jumper", variant: "M", onShelf: 2, revision: 1, isCounted: true };
const none: Counts = new Map();
const steps = (counts: Counts) =>
  changesIn(counts).map(({ variant, from, to }) => [variant, from, to]);

it("saves the difference to what somebody saw when they began to type", () => {
  const begun = typeCount(none, small, "1");
  // One is sent before the second key, and the list has loaded again.
  const counts = typeCount(begun, { ...small, onShelf: 1 }, "10");
  expect(steps(counts)).toEqual([["S", 2, 10]]);
  expect(steps(typeCount(counts, small, null))).toEqual([["S", 2, null]]);
  expect(steps(typeCount(counts, small, "ten"))).toEqual([]);
});

it("takes none as an answer for something that nobody has counted", () => {
  const counts = typeCount(none, { ...small, onShelf: 0, isCounted: false }, "0");
  expect(steps(counts)).toEqual([["S", 0, 0]]);
  const [batch] = batchesOf(counts);
  expect(steps(startFrom(counts, batch!))).toEqual([]);
});

it("keeps the count of another size typed while saving the first", () => {
  const sent = typeCount(none, small, "10");
  const [batch] = batchesOf(sent);
  const counts = unfinished(startFrom(typeCount(sent, medium, "7"), batch!));
  expect(steps(counts)).toEqual([["M", 2, 7]]);
});

it("retries the original count before applying a newer count of the same size", () => {
  const sent = typeCount(none, small, "10");
  const [lost] = batchesOf(sent);
  const retry = batchesOf(typeCount(sent, small, "12"), lost);
  expect(retry).toMatchObject([
    {
      once: lost?.once,
      changes: [{ product: "jumper", variant: "S", revision: 1, from: 2, to: 10 }],
    },
    { changes: [{ product: "jumper", variant: "S", revision: 2, from: 10, to: 12 }] },
  ]);
  expect(retry[1]?.once).not.toBe(lost?.once);
});

it("asks for a recount only for changed sizes in the refused batch", () => {
  const counts = typeCount(typeCount(none, small, "0"), medium, "0");
  const [first] = batchesOf(counts, undefined, 1);
  const now = [
    { ...small, onShelf: 1 },
    { ...medium, revision: 2 },
  ];
  expect(soldMeanwhile(first!, now)).toEqual(new Set(["S"]));
});

it("splits 101 counts at the shop limit without dropping the last size", () => {
  const counts = Array.from({ length: 101 }, (_, index) => String(index + 1)).reduce(
    (all, variant) => typeCount(all, { ...small, variant }, "0"),
    none,
  );
  const batches = batchesOf(counts);
  expect(batches.map(({ changes }) => changes.length)).toEqual([100, 1]);
  expect(batches[1]?.changes).toEqual([
    { product: "jumper", variant: "101", revision: 1, from: 2, to: 0 },
  ]);
});

it("leaves a removed size out of a retry even if the original reply was lost", () => {
  const kept = typeCount(none, small, "7");
  const [lost] = batchesOf(typeCount(kept, medium, "42"));
  const retry = batchesOf(kept, lost);
  expect(retry).toMatchObject([{ changes: [{ variant: "S", revision: 1, from: 2, to: 7 }] }]);
  expect(retry[0]?.once).not.toBe(lost?.once);
});
