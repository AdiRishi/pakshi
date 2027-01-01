import { createStaffClient, decide, type Decision } from "@repo/staff-client";
import { expect, it } from "vitest";

import { filledIn, saveEntries, typeEntry, type Filled } from "../../../src/shop/stock/entries.ts";

const box = {
  shirt: typeEntry(undefined, 5, 1),
  scarf: typeEntry(undefined, 2, 1),
  hat: typeEntry(undefined, 3, 1),
};

const ok = { ok: null };
const refused = (earlier?: "saved" | "none") => ({
  refused: { _tag: "Refusal", code: "condition", message: "No.", ...(earlier && { earlier }) },
});

/** Saves numbers through the staff client. `reply` stands for the shop, and may throw. */
function shopThat(reply: (item: string) => object) {
  const client = createStaffClient({
    send: async (_path, { body }) => {
      const item = Object.keys(box).find(
        (name) => typeof body === "string" && body.includes(`"item":"${name}"`),
      );
      return Response.json(reply(item ?? ""));
    },
  });
  const decisions = new Map<string, Decision<void>>();
  return ({ item, units, once: key }: Filled) => {
    const decision = decisions.get(key) ?? decide(client, key);
    decisions.set(key, decision);
    return decision.send("stock.adjust", (once) => ({
      once,
      location: "main",
      reason: "received",
      lines: [{ item, units }],
      note: null,
    }));
  };
}
const offline = (): never => {
  throw new TypeError("Failed to fetch");
};

it("leaves the interrupted and unsent deliveries open after losing a reply", async () => {
  const send = shopThat((item) => (item === "scarf" ? offline() : ok));
  const result = await saveEntries(filledIn("received", box), send);
  expect(result.done).toEqual(["shirt"]);
  expect(result.refused).toEqual([]);
  expect(result.stopped).toBeInstanceOf(Error);
});

it("takes a corrected delivery out of the form when the shop says that the first was saved", async () => {
  let isLost = false;
  const send = shopThat(() => {
    if (isLost) return refused("saved");
    isLost = true;
    return offline();
  });
  await saveEntries(filledIn("received", { scarf: box.scarf }), send);
  const corrected = filledIn("received", { scarf: typeEntry(box.scarf, 9, 2) });
  expect(corrected).toEqual([{ item: "scarf", once: box.scarf.once, revision: 1, units: 9 }]);
  expect(await saveEntries(corrected, send)).toMatchObject({
    done: [],
    refused: [{ item: "scarf", isRecorded: true, isUnsure: false }],
  });
});

it("doesn't call a number unsaved when an older shop can't tell after a lost reply", async () => {
  let isLost = false;
  const send = shopThat(() => {
    if (isLost) return refused();
    isLost = true;
    return offline();
  });
  const entries = filledIn("received", { scarf: box.scarf });
  await saveEntries(entries, send);
  expect((await saveEntries(entries, send)).refused).toMatchObject([
    { item: "scarf", isRecorded: false, isUnsure: true },
  ]);
});

it("leaves a stale count for review and saves counts for the other items", async () => {
  const send = shopThat((item) => (item === "shirt" ? refused("none") : ok));
  const result = await saveEntries(filledIn("count", box), send);
  expect(result.done).toEqual(["scarf", "hat"]);
  expect(result.refused).toMatchObject([{ item: "shirt", isRecorded: false, isUnsure: false }]);
});

it("records a physical zero but omits blank counts and empty deliveries", () => {
  const entries = { shirt: typeEntry(undefined, 0, 0), scarf: typeEntry(undefined, null, 0) };
  expect(filledIn("count", entries)).toMatchObject([{ item: "shirt", units: 0 }]);
  expect(filledIn("received", entries)).toEqual([]);
});
