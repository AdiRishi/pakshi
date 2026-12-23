import { expect, it } from "vitest";

import {
  detailsFor,
  emptyDetail,
  fieldLabel,
  plainResult,
  readDetails,
} from "../../../src/activity/details.ts";

const row = { ...emptyDetail(), name: "bookingId", value: "bay-1" };

it("sends a yes or no answer as a boolean and a number as a number", () => {
  const rows = [
    row,
    { ...emptyDetail(), name: "approved", kind: "boolean", value: "no" } as const,
    { ...emptyDetail(), name: "places", kind: "number", value: "4" } as const,
  ];
  expect(readDetails({ mode: "fields", rows })).toEqual({
    status: "ready",
    value: { bookingId: "bay-1", approved: false, places: 4 },
  });
});

it("asks for every field of an earlier run before sending a decision that cannot be changed", () => {
  const details = detailsFor([
    { name: "approved", kind: "boolean" },
    { name: "places", kind: "number" },
  ]);
  const result = readDetails(details);
  expect(result.status === "incomplete" && [...result.problems.values()]).toEqual([
    "boolean",
    "number",
  ]);
});

it("rejects unnamed and repeated details", () => {
  const unnamed = { ...emptyDetail(), value: "bay-1" };
  const repeated = { ...row, id: "again", name: " bookingId " };
  const result = readDetails({ mode: "fields", rows: [row, repeated, unnamed] });
  expect(result.status === "incomplete" && [...result.problems.values()]).toEqual([
    "duplicate",
    "duplicate",
    "name",
  ]);
});

it("sends no details for a workflow that needs none", () => {
  expect(readDetails(detailsFor([]))).toEqual({ status: "ready", value: {} });
});

it("reads nested data as JSON and reports a typing mistake", () => {
  expect(readDetails({ mode: "json", text: '{"dates":["2026-03-21"]}' })).toEqual({
    status: "ready",
    value: { dates: ["2026-03-21"] },
  });
  expect(readDetails({ mode: "json", text: "{dates}" })).toEqual({ status: "invalidJson" });
});

it("lists a flat result and leaves nested or empty ones as they are", () => {
  expect(plainResult({ bookingId: "bay-1", hours: null })).toEqual([
    ["bookingId", "bay-1"],
    ["hours", null],
  ]);
  expect(plainResult({ dates: ["2026-03-21"] })).toBeUndefined();
  expect(plainResult({})).toBeUndefined();
  expect(plainResult("done")).toBeUndefined();
});

it.each([
  ["bookingId", "Booking ID"],
  ["staff-decision", "Staff decision"],
  ["check_calendar", "Check calendar"],
])("shows %s as %s", (name, label) => {
  expect(fieldLabel(name)).toBe(label);
});
