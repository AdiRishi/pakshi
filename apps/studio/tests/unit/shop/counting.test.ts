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

it("keeps what somebody types while the numbers before are being saved", () => {
  const sent = typeCount(none, small, "10");
  const [batch] = batchesOf(sent);
  const counts = unfinished(startFrom(typeCount(sent, medium, "7"), batch!));
  expect(steps(counts)).toEqual([["M", 2, 7]]);
  expect([...counts.keys()]).toEqual(["M"]);
});

it("sends a batch without an answer again under its own name, and then what came on top", () => {
  const sent = typeCount(none, small, "10");
  const [lost] = batchesOf(sent);
  const [first, second, ...others] = batchesOf(typeCount(sent, small, "12"), lost);
  expect(first).toBe(lost);
  expect(second).toMatchObject({ changes: [{ variant: "S", from: 10, to: 12 }] });
  expect(second?.once).not.toBe(lost?.once);
  expect(others).toEqual([]);
});

it("asks to count again only what was sent while a batch was refused", () => {
  const counts = Array.from({ length: 101 }, (_, index) => `${index}`).reduce(
    (all, variant) => typeCount(all, { ...small, variant }, "0"),
    none,
  );
  const [first, second] = batchesOf(counts);
  expect(first?.changes).toHaveLength(100);
  // The first hundred are saved, and the last thing was sent down to one.
  const now = counts
    .keys()
    .map((variant) => ({ variant, revision: 1, onShelf: variant === "100" ? 1 : 0 }));
  expect([...soldMeanwhile(second!, [...now])]).toEqual(["100"]);
});
