import type { PageEntry } from "@pakshi/staff";
import { expect, it } from "vitest";

import { knownView, queryFor, PageView } from "../../../src/pages/view.ts";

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

// Thursday 31 December 2026, in whichever time zone the tests run.
const now = new Date(2026, 11, 31, 16, 45);
const query = (view: PageView) => queryFor(appointments, knownView(appointments, view), now);
const local = (year: number, month: number, day: number) =>
  new Date(year, month, day).toISOString();

it("lists a day from midnight to midnight where staff are, in time order", () => {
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
