import assert from "node:assert/strict";
import { test } from "node:test";

import { dropOffDays } from "../src/days.ts";
import {
  type Outcome,
  type RepairState,
  type Stage,
  estimateMenu,
  issueEstimate,
  moveRepair,
} from "../src/repairs.ts";

const menu = estimateMenu({
  price: 24.99,
  estimates: [{ data: { item: "New chain fitted", price: 57 } }],
});
const today = "2026-12-29";

interface Repair extends RepairState {
  estimatePence?: number;
}
const booked: Repair = { stage: "requested", status: "open" };

function apply(repair: Repair, outcome: Outcome) {
  assert("changes" in outcome, "refused" in outcome ? outcome.refused : "");
  return { ...repair, ...outcome.changes };
}
const move = (repair: Repair, to: Stage, day = today) => apply(repair, moveRepair(repair, to, day));
const estimate = (repair: Repair, item: string) =>
  apply(repair, issueEstimate(repair, item, menu, today));
const refusal = (outcome: Outcome) => ("refused" in outcome ? outcome.refused : null);

await test("staff take a repair from drop-off to collection and record each day", () => {
  let repair = move(booked, "received");
  repair = estimate(repair, "new chain fitted");
  repair = move(repair, "repairing", "2026-12-30");
  repair = move(repair, "ready", "2026-12-31");
  repair = move(repair, "collected", "2027-01-02");
  assert.deepEqual(repair, {
    stage: "collected",
    status: "open",
    estimateItem: "New chain fitted",
    estimatePence: 5700,
    receivedOn: "2026-12-29",
    estimatedOn: "2026-12-29",
    startedOn: "2026-12-30",
    readyOn: "2026-12-31",
    collectedOn: "2027-01-02",
  });
});

await test("work needs the rider's agreement to its estimate, and again when that changes", () => {
  const received = move(booked, "received");
  assert.match(refusal(moveRepair(received, "repairing", today)) ?? "", /Issue an estimate/u);
  const started = move(estimate(received, "Standard work"), "repairing");
  const again = estimate(started, "New chain fitted");
  assert.equal(again.estimatePence, 5700);
  assert.match(refusal(moveRepair(again, "ready", today)) ?? "", /Estimate issued/u);
});

await test("staff can only issue the prices now on the price list", () => {
  const received = move(booked, "received");
  assert.match(refusal(issueEstimate(received, "Respray", menu, today)) ?? "", /New chain fitted/u);
});

await test("riders can drop off on the next ten open days, which skip holidays", () => {
  assert.deepEqual(dropOffDays("2026-12-24"), [
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-02",
    "2027-01-05",
    "2027-01-06",
    "2027-01-07",
    "2027-01-08",
    "2027-01-09",
    "2027-01-12",
  ]);
});
