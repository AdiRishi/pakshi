import { expect, it } from "vitest";

import {
  afterReminder,
  comingPeriod,
  hasBegun,
  nextStep,
  type RenewalState,
} from "../../src/rules/renewals.ts";

const at = (text: string) => Date.parse(`${text}:00Z`);
const state = (change: Partial<RenewalState> = {}): RenewalState => ({
  paidUntil: at("2027-06-10T09:00"),
  renews: true,
  takesHours: 0,
  failedAt: null,
  failures: 0,
  reminders: 0,
  warns: false,
  notice: 7 * 86_400_000,
  isPaused: false,
  pausedUntil: null,
  owedSince: null,
  isReplaced: false,
  startsAt: null,
  times: null,
  timesPaid: 0,
  ...change,
});

it.each<[string, Partial<RenewalState>, string, string]>([
  ["charges when the paid time ends", {}, "charge", "2027-06-10T09:00"],
  [
    "asks earlier where a bank has to warn the buyer",
    { takesHours: 37 },
    "charge",
    "2027-06-08T20:00",
  ],
  ["stops when it was cancelled", { renews: false }, "end", "2027-06-10T09:00"],
  [
    "tries again after a day",
    { failedAt: at("2027-06-10T09:00"), failures: 1 },
    "charge",
    "2027-06-11T09:00",
  ],
  [
    "then after three days",
    { failedAt: at("2027-06-10T09:00"), failures: 2 },
    "charge",
    "2027-06-13T09:00",
  ],
  [
    "then after five days",
    { failedAt: at("2027-06-10T09:00"), failures: 3 },
    "charge",
    "2027-06-15T09:00",
  ],
  [
    "ends a week after the paid time",
    { failedAt: at("2027-06-10T09:00"), failures: 4 },
    "end",
    "2027-06-17T09:00",
  ],
  [
    "never tries after the end",
    { failedAt: at("2027-06-14T09:00"), failures: 2 },
    "end",
    "2027-06-17T09:00",
  ],
  ["tells the buyer a week before", { warns: true }, "warn", "2027-06-03T09:00"],
  [
    "a week before the bank is asked, where that is earlier",
    { warns: true, takesHours: 37 },
    "warn",
    "2027-06-01T20:00",
  ],
  [
    "tells the buyer in a pause that ends less than a week before the charge",
    { warns: true, pausedUntil: at("2027-06-08T00:00") },
    "warn",
    "2027-06-03T09:00",
  ],
  ["sends a link three days ahead", { takesHours: null }, "remind", "2027-06-07T09:00"],
  ["and again on the day", { takesHours: null, reminders: 1 }, "remind", "2027-06-10T09:00"],
  ["and ends a week later", { takesHours: null, reminders: 2 }, "end", "2027-06-17T09:00"],
  [
    "only runs out once another plan has its place",
    { isReplaced: true, failedAt: at("2027-06-10T09:00"), failures: 1 },
    "end",
    "2027-06-10T09:00",
  ],
  [
    "starts when the older plans end",
    { startsAt: at("2027-06-10T09:00") },
    "start",
    "2027-06-10T09:00",
  ],
  [
    "asks before it starts where a bank has to warn the buyer",
    { startsAt: at("2027-06-10T09:00"), takesHours: 37 },
    "charge",
    "2027-06-08T20:00",
  ],
])("%s", (_, change, what, time) => {
  expect(nextStep(state(change))).toEqual({ what, at: at(time) });
});

it("counts no email ahead once the period is over", () => {
  expect(afterReminder(state(), at("2027-06-07T09:00"))).toBe(1);
  expect(afterReminder(state(), at("2027-06-12T09:00"))).toBe(2);
});

it("lets money on its way pay for a period only once that has begun", () => {
  expect(hasBegun(state(), at("2027-06-09T03:00"))).toBe(false);
  expect(hasBegun(state(), at("2027-06-10T09:00"))).toBe(true);
});

it("charges nobody for weeks in which the site was away", () => {
  const plan = { ...state(), calendar: { from: at("2027-01-10T09:00"), periods: 5 } };
  const comingAt = (now: string, failures = 0) =>
    comingPeriod({ ...plan, every: "month", failures }, { now: at(now), timeZone: "UTC" });
  const usual = {
    starts: at("2027-06-10T09:00"),
    until: at("2027-07-10T09:00"),
    calendar: { from: at("2027-01-10T09:00"), periods: 6 },
  };
  expect(comingAt("2027-06-12T09:00")).toEqual(usual);
  // The card failed, so the site was there and they had the time.
  expect(comingAt("2027-06-25T09:00", 2)).toEqual(usual);
  expect(comingAt("2027-06-25T09:00")).toEqual({
    starts: at("2027-06-25T09:00"),
    until: at("2027-07-25T09:00"),
    calendar: { from: at("2027-06-25T09:00"), periods: 1 },
  });
});
