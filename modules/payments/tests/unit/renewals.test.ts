import { expect, it } from "vitest";

import { nextStep, type RenewalState } from "../../src/rules/renewals.ts";

const at = (text: string) => Date.parse(`${text}:00Z`);
const state = (change: Partial<RenewalState> = {}): RenewalState => ({
  paidUntil: at("2027-06-10T09:00"),
  renews: true,
  takesHours: 0,
  failedAt: null,
  failures: 0,
  reminders: 0,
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
  ["sends a link three days ahead", { takesHours: null }, "remind", "2027-06-07T09:00"],
  ["and again on the day", { takesHours: null, reminders: 1 }, "remind", "2027-06-10T09:00"],
  ["and ends a week later", { takesHours: null, reminders: 2 }, "end", "2027-06-17T09:00"],
])("%s", (_, change, what, time) => {
  expect(nextStep(state(change))).toEqual({ what, at: at(time) });
});
