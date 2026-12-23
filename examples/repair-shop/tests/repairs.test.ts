import assert from "node:assert/strict";
import { test } from "node:test";

import { dayKey, dropOffDays } from "../src/days.ts";
import { type RepairValues, estimateMenu, nextSteps, readRepair } from "../src/repairs.ts";

const menu = estimateMenu({
  price: 24.99,
  estimates: [{ data: { item: "New chain fitted", price: 57 } }],
});

const booked = readRepair({
  contact: "sam@example.com",
  phone: "020 7946 0100",
  bike: "Green Dawes Galaxy",
  problem: "The gears skip under load",
  serviceId: "gears",
  serviceName: "Gear tune",
  dropOffOn: "2026-12-29",
});

function choose(repair: RepairValues, value: string, today: string, options = menu): RepairValues {
  const step = nextSteps(repair, options, today).find((candidate) => candidate.value === value);
  assert(step, `${value} is not offered while the repair is ${repair.stage}`);
  return { ...repair, ...step.changes };
}

function offers(repair: RepairValues, options = menu) {
  return nextSteps(repair, options, "2026-12-30").map(({ value }) => value);
}

await test("staff take a repair from drop-off to collection and record each day", () => {
  let repair = choose(booked, "receive", "2026-12-29");
  repair = choose(repair, "estimate:5700:New chain fitted", "2026-12-29");
  repair = choose(repair, "start", "2026-12-30");
  repair = choose(repair, "finish", "2026-12-31");
  repair = choose(repair, "collect", "2027-01-02");

  assert.deepEqual(repair, {
    ...booked,
    stage: "collected",
    estimateItem: "New chain fitted",
    estimatePence: 5700,
    receivedOn: "2026-12-29",
    estimatedOn: "2026-12-29",
    startedOn: "2026-12-30",
    readyOn: "2026-12-31",
    collectedOn: "2027-01-02",
  });
});

await test("work cannot start before the rider has an estimate", () => {
  assert(!offers(booked).includes("start"));
  assert(!offers(choose(booked, "receive", "2026-12-29")).includes("start"));
});

await test("a new estimate during the repair needs the rider to agree again", () => {
  let repair = choose(booked, "receive", "2026-12-29");
  repair = choose(repair, "estimate:2499:Standard work", "2026-12-29");
  repair = choose(repair, "start", "2026-12-29");
  repair = choose(repair, "estimate:5700:New chain fitted", "2026-12-30");

  assert.equal(repair.stage, "estimated");
  assert.equal(repair.estimatePence, 5700);
  assert(!offers(repair).includes("finish"));
});

await test("staff can no longer issue a price after it leaves the price list", () => {
  const received = choose(booked, "receive", "2026-12-29");
  const raised = estimateMenu({ price: 30 });

  assert(!offers(received, raised).includes("estimate:2499:Standard work"));
  assert(offers(received, raised).includes("estimate:3000:Standard work"));
});

await test("a repair keeps its agreed price when staff withdraw the service", () => {
  let repair = choose(booked, "receive", "2026-12-29");
  repair = choose(repair, "estimate:2499:Standard work", "2026-12-29");
  repair = choose(repair, "start", "2026-12-30", []);
  assert.equal(repair.estimatePence, 2499);
});

await test("a free safety check can proceed without offering negative estimates", () => {
  const checks = estimateMenu({
    price: 0,
    estimates: [{ data: { item: "Bad price", price: -1 } }],
  });
  const received = choose(booked, "receive", "2026-12-29");
  const free = choose(received, "estimate:0:Standard work", "2026-12-29", checks);
  assert.equal(choose(free, "start", "2026-12-29", checks).estimatePence, 0);
  assert(!offers(received, checks).includes("estimate:-100:Bad price"));
});

await test("reopening after a mistaken check-in leaves the bike due to arrive", () => {
  const received = choose(booked, "receive", "2026-12-29");
  const corrected = choose(received, "undo:requested", "2026-12-29");
  const cancelled = choose(corrected, "cancel", "2026-12-29");
  const reopened = choose(cancelled, "undo:requested", "2026-12-29");
  assert(offers(reopened).includes("receive"));
});

await test("staff can finish a reopened repair even after withdrawing its service", () => {
  let repair = choose(booked, "receive", "2026-12-29");
  repair = choose(repair, "estimate:2499:Standard work", "2026-12-29");
  repair = choose(repair, "start", "2026-12-29");
  repair = choose(repair, "cancel", "2026-12-30", []);
  assert(!offers(repair, []).includes("finish"));
  repair = choose(repair, "undo:repairing", "2026-12-30", []);
  repair = choose(repair, "finish", "2026-12-31", []);
  assert.equal(repair.estimatePence, 2499);
  assert.equal(repair.stage, "ready");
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
