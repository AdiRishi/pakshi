import type { PageEntry } from "@pakshi/staff";
import { expect, it } from "vitest";

import { queryFor } from "../../../src/pages/view.ts";

const appointments: PageEntry = {
  type: "page",
  address: "/pages/data/appointments",
  module: "data",
  name: "appointments",
  label: "Appointments",
  badge: false,
  can: { create: true, update: true, delete: true },
  actions: [],
  filters: ["patient", "startsAt"],
  sorts: ["startsAt"],
  fields: {
    patient: { type: "text", required: true },
    startsAt: { type: "datetime", required: true },
  },
};

it.each([
  {
    day: "31 December in Auckland",
    now: "2026-12-31T03:45:00Z",
    timeZone: "Pacific/Auckland",
    from: "2026-12-30T11:00:00.000Z",
    to: "2026-12-31T11:00:00.000Z",
  },
  {
    day: "the day the clocks change in London",
    now: "2027-03-28T12:00:00Z",
    timeZone: "Europe/London",
    from: "2027-03-28T00:00:00.000Z",
    to: "2027-03-28T23:00:00.000Z",
  },
])("lists $day from midnight to midnight at the site", ({ now, timeZone, from, to }) => {
  const view = {
    where: { startsAt: { days: "today" }, patient: { contains: "ash" } },
    sort: "startsAt",
  } as const;
  expect(queryFor(appointments, view, { now: Date.parse(now), timeZone })).toEqual({
    where: { startsAt: { gte: from, lt: to }, patient: { contains: "ash" } },
    orderBy: { startsAt: "asc" },
  });
});
