import type { PageEntry } from "@pakshi/staff";
import { expect, it } from "vitest";

import { knownView, momentsIn, queryFor, PageView } from "../../../src/pages/view.ts";

const appointments: PageEntry = {
  type: "page",
  address: "/pages/data/appointments",
  module: "data",
  name: "appointments",
  label: "Appointments",
  badge: false,
  can: { create: true, update: true, delete: true },
  actions: [],
  filters: ["patient", "startsAt", "reviewOn", "status", "notes"],
  sorts: ["createdAt", "updatedAt", "patient", "startsAt", "reviewOn", "status"],
  fields: {
    patient: { type: "text", required: true },
    startsAt: { type: "datetime", required: true },
    reviewOn: { type: "date" },
    status: { type: "select", options: ["booked", "cancelled"] },
    notes: { type: "list", of: { type: "text" } },
  },
};

// Thursday 31 December 2026, 16:45 in Auckland, which is 13 hours ahead of UTC.
const now = { now: Date.UTC(2026, 11, 31, 3, 45), timeZone: "Pacific/Auckland" };
const query = (view: PageView) => queryFor(appointments, knownView(appointments, view), now);
/** Midnight in Auckland. */
const local = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day, -13)).toISOString();

it("lists a day from midnight to midnight at the site, in time order", () => {
  expect(query({ where: { startsAt: { days: "today" } }, sort: "startsAt" })).toEqual({
    where: { startsAt: { gte: local(2026, 11, 31), lt: local(2027, 0, 1) } },
    orderBy: { startsAt: "asc" },
  });
  expect(query({ where: { startsAt: { days: "upcoming" } } }).where).toEqual({
    startsAt: { gte: local(2026, 11, 31) },
  });
  expect(query({ where: { startsAt: { days: "tomorrow" } } }).where).toEqual({
    startsAt: { gte: local(2027, 0, 1), lt: local(2027, 0, 2) },
  });
  expect(
    query({ where: { startsAt: { days: "week" }, reviewOn: { days: "week" } } }).where,
  ).toEqual({
    startsAt: { gte: local(2026, 11, 28), lt: local(2027, 0, 4) },
    reviewOn: { gte: "2026-12-28", lte: "2027-01-03" },
  });
});

it("gives a day an hour less or more when the clocks change", () => {
  const today = (moment: string) =>
    queryFor(
      appointments,
      { where: { startsAt: { days: "today" } } },
      {
        now: Date.parse(moment),
        timeZone: "Europe/London",
      },
    ).where;
  expect(today("2027-03-28T12:00:00Z")).toEqual({
    startsAt: { gte: "2027-03-28T00:00:00.000Z", lt: "2027-03-28T23:00:00.000Z" },
  });
  expect(today("2027-10-31T12:00:00Z")).toEqual({
    startsAt: { gte: "2027-10-30T23:00:00.000Z", lt: "2027-11-01T00:00:00.000Z" },
  });
});

it("knows which moments on a page depend on the clock", () => {
  const rows = [
    {
      id: "one",
      createdAt: "2026-12-01T09:00:00.000Z",
      startsAt: "2027-07-01T08:00:00.000Z",
      reviewOn: "2027-01-04",
    },
  ];
  expect(momentsIn(appointments, {}, rows)).toEqual([
    Date.UTC(2026, 11, 1, 9),
    Date.UTC(2027, 6, 1, 8),
  ]);
  expect(momentsIn(appointments, { where: { reviewOn: { days: "today" } } }, [])).toEqual([]);
  expect(momentsIn(appointments, { where: { startsAt: { days: "today" } } }, [])).toHaveLength(1);
});

it("opens in the page's own order until staff choose another", () => {
  const latest: PageEntry = { ...appointments, orderBy: { startsAt: "desc" } };
  expect(queryFor(latest, {}, now)).toEqual({ orderBy: { startsAt: "desc" } });
  expect(queryFor(latest, { order: "asc" }, now)).toEqual({ orderBy: { startsAt: "asc" } });
  expect(queryFor(latest, { sort: "patient" }, now)).toEqual({ orderBy: { patient: "asc" } });
});

it("includes both ends of a range, and either end can be open", () => {
  const range = { from: "2027-01-04", to: "2027-01-05" };
  expect(query({ where: { startsAt: range, reviewOn: { from: range.from } } }).where).toEqual({
    startsAt: { gte: local(2027, 0, 4), lt: local(2027, 0, 6) },
    reviewOn: { gte: "2027-01-04" },
  });
});

it("leaves out filters that are unfinished or name a field the site has dropped", () => {
  const where = {
    patient: { contains: "" },
    status: { is: "" },
    startsAt: {},
    phone: { contains: "0100" },
  };
  expect(query({ where, sort: "phone" })).toEqual(query({}));
  expect(query({ where: { patient: { contains: "ash" }, notes: { empty: true } } })).toEqual({
    where: { patient: { contains: "ash" }, notes: { empty: true } },
    orderBy: { createdAt: "desc" },
  });
});

it.each([
  { status: { is: "arrived" } },
  { reviewOn: { from: "2027-02-30" } },
  { patient: { days: "today" } },
  { startsAt: { contains: "2027" } },
  { notes: { is: "allergy" } },
] satisfies PageView["where"][])("ignores a filter its field cannot use: %o", (where) => {
  expect(knownView(appointments, { where })).toEqual({ where: undefined });
  const patient = { contains: "ash" };
  expect(knownView(appointments, { where: { ...where, patient } }).where).toEqual({ patient });
});

it("opens an address it cannot read as the plain list", () => {
  const broken = { where: { status: { like: "book" } }, sort: 4, order: "sideways" };
  expect(query(PageView.parse(broken))).toEqual(query({}));
});

it("asks a page only for what its module can do", () => {
  const seats = { ...appointments, filters: ["status"], sorts: [] };
  const view = {
    where: { status: { is: "booked" }, patient: { contains: "ash" } },
    sort: "createdAt",
  };
  expect(queryFor(seats, knownView(seats, view), now)).toEqual({ where: { status: "booked" } });
  expect(queryFor(seats, knownView(seats, {}), now)).toEqual({});
});
