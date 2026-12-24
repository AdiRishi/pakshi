import assert from "node:assert/strict";
import { test } from "node:test";

import { dayKey, dropOffDays } from "../src/days.ts";
import {
  type Outcome,
  type RepairState,
  type Stage,
  estimateMenu,
  issueEstimate,
  moveRepair,
  setCancelled,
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
const estimate = (repair: Repair, item: string, options = menu) =>
  apply(repair, issueEstimate(repair, item, options, today));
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

await test("work cannot start before the rider has agreed an estimate", () => {
  assert.match(refusal(moveRepair(booked, "repairing", today)) ?? "", /Issue an estimate/u);
  const received = move(booked, "received");
  assert.match(refusal(moveRepair(received, "repairing", today)) ?? "", /Issue an estimate/u);
  assert.match(refusal(moveRepair(received, "collected", today)) ?? "", /one stage at a time/u);
});

await test("a new estimate during the repair needs the rider to agree again", () => {
  const started = move(estimate(move(booked, "received"), "Standard work"), "repairing");
  const again = estimate(started, "New chain fitted");
  assert.equal(again.stage, "estimated");
  assert.equal(again.estimatePence, 5700);
  assert.match(refusal(moveRepair(again, "ready", today)) ?? "", /Estimate issued/u);
});

await test("staff can only issue the prices now on the price list", () => {
  const received = move(booked, "received");
  assert.match(
    refusal(issueEstimate(received, "Respray", menu, today)) ?? "",
    /Standard work \(£24\.99\), New chain fitted \(£57/u,
  );
  assert.match(
    refusal(issueEstimate(received, "Standard work", [], today)) ?? "",
    /Publish this service again/u,
  );
  const free = estimateMenu({
    price: 0,
    estimates: [{ data: { item: "Bad price", price: -1 } }],
  });
  assert.equal(estimate(received, "Standard work", free).estimatePence, 0);
  assert.match(refusal(issueEstimate(received, "Bad price", free, today)) ?? "", /Bad price/u);
});

await test("a mistake moves back one stage and keeps the agreed price", () => {
  const started = move(estimate(move(booked, "received"), "Standard work"), "repairing");
  const back = move(move(started, "ready"), "repairing");
  assert.equal(back.stage, "repairing");
  assert.equal(back.estimatePence, 2499);
});

await test("a cancelled repair stays where it was until staff reopen it", () => {
  const received = move(booked, "received");
  const cancelled = apply(received, setCancelled(received, true));
  assert.match(refusal(moveRepair(cancelled, "estimated", today)) ?? "", /Reopen/u);
  const reopened = apply(cancelled, setCancelled(cancelled, false));
  assert.equal(estimate(reopened, "Standard work").stage, "estimated");
  const ready = move(move(estimate(received, "Standard work"), "repairing"), "ready");
  assert.match(refusal(setCancelled(ready, true)) ?? "", /collect the bike/u);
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

await test("the shop's day follows London time in summer", () => {
  assert.equal(dayKey(new Date("2026-06-30T23:30:00Z")), "2026-07-01");
});
