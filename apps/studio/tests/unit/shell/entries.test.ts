import type { ScreenEntry, StudioEntry } from "@pakshi/staff";
import { expect, it } from "vitest";

import { groupAt, placeAt, placeBelow } from "../../../src/shell/entries.ts";

const screen = (address: string): ScreenEntry => ({
  type: "screen",
  address,
  label: address,
  badge: false,
});
const entries: readonly StudioEntry[] = [
  {
    type: "group",
    name: "store",
    label: "Store",
    entries: ["/store/products", "/store/stock"].map(screen),
  },
  { type: "group", name: "activity", label: "Activity", entries: [screen("/activity/jobs")] },
  screen("/inbox"),
];

it("opens an address and everything below it, but not one that only starts the same", () => {
  expect(placeAt(entries, "/inbox/3f2a")?.address).toBe("/inbox");
  expect(placeAt(entries, "/store/products/loop-map")?.address).toBe("/store/products");
  expect(placeAt(entries, "/inbox-archive")).toBeUndefined();
  expect(placeAt(entries, "/team")).toBeUndefined();
});

it("leads an address without a screen to the first one below it", () => {
  expect(placeBelow(entries, "/store")?.address).toBe("/store/products");
  expect(placeBelow(entries, "/activity")?.address).toBe("/activity/jobs");
  expect(placeBelow(entries, "/")?.address).toBe("/store/products");
  expect(placeBelow(entries, "/team")).toBeUndefined();
});

it("offers sections only where there is a choice", () => {
  expect(groupAt(entries, "/store/stock")?.name).toBe("store");
  expect(groupAt(entries, "/activity/jobs")).toBeUndefined();
});
