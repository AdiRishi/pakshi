import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";
import { expect, it } from "vitest";

import { filledIn, saveEntries, typeEntry } from "../../../src/shop/stock/entries.ts";

const box = {
  shirt: typeEntry(undefined, 5, 1),
  scarf: typeEntry(undefined, 2, 1),
  hat: typeEntry(undefined, 3, 1),
};

it("leaves the interrupted and unsent deliveries open after losing a reply", async () => {
  const result = await saveEntries(filledIn("received", box), {
    send: async ({ item }) => {
      if (item === "scarf") throw new StaffCallFailed("Offline");
    },
    wasRecorded: async () => false,
  });
  expect(result.done).toEqual(["shirt"]);
  expect(result.stopped).toBeInstanceOf(StaffCallFailed);
});

it("identifies an already recorded delivery when staff correct its quantity after a lost reply", async () => {
  const corrected = typeEntry(box.scarf, 9, 2);
  const entries = filledIn("received", { scarf: corrected });
  expect(entries).toEqual([{ item: "scarf", once: box.scarf.once, revision: 1, units: 9 }]);
  const result = await saveEntries(entries, {
    send: async () => {
      throw new StaffRefusal({
        _tag: "Refusal",
        code: "condition",
        message: "Different quantity.",
      });
    },
    wasRecorded: async ({ once }) => once === box.scarf.once,
  });
  expect(result.refused).toMatchObject([{ item: "scarf", isRecorded: true }]);
  expect(result.done).toEqual([]);
});

it("leaves a stale count for review and saves counts for the other items", async () => {
  const result = await saveEntries(filledIn("count", box), {
    send: async ({ item }) => {
      if (item === "shirt")
        throw new StaffRefusal({
          _tag: "Refusal",
          code: "condition",
          message: "Somebody counted it.",
        });
    },
    wasRecorded: async () => false,
  });
  expect(result.done).toEqual(["scarf", "hat"]);
  expect(result.refused).toMatchObject([{ item: "shirt", isRecorded: false }]);
});

it("records a physical zero but omits blank counts and empty deliveries", () => {
  const entries = { shirt: typeEntry(undefined, 0, 0), scarf: typeEntry(undefined, null, 0) };
  expect(filledIn("count", entries)).toMatchObject([{ item: "shirt", units: 0 }]);
  expect(filledIn("received", entries)).toEqual([]);
});
