import { defineSite, field, money, query, records } from "pakshi";
import { expect } from "vitest";

import { test } from "../support/local.ts";
import { openSite } from "../support/site-worker.ts";

const station = defineSite({
  name: "Field station",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "desk@station.example" },
  payments: { currencies: { GBP: "stripe" } },
  data: {
    stays: records({
      fields: { arrival: field.date(), departure: field.date() },
      capacity: [
        { name: "beds", max: 2, during: ["arrival", "departure"] },
        { name: "permits", max: 12 },
      ],
    }),
  },
});

const night = (day: number) => ({
  arrival: `2027-03-${day}`,
  departure: `2027-03-${day + 1}`,
});

type AskRuntime = (request: Request) => Promise<Response>;

function watchRequests(ask: AskRuntime) {
  const requests: Promise<unknown>[] = [];
  const { visit } = openSite(station, {
    runtime(request) {
      if (new URL(request.url).pathname === "/call") requests.push(request.clone().json());
      return ask(request);
    },
  });
  return { visit, requests };
}

async function readCalendar(ask: AskRuntime, first: string, length: number) {
  const { visit, requests } = watchRequests(ask);
  const start = Temporal.PlainDate.from(first);
  const calendar = query(() =>
    Promise.all(
      Array.from({ length }, (_, days) =>
        station.data.stays.left({
          arrival: start.add({ days }).toString(),
          departure: start.add({ days: days + 1 }).toString(),
        }),
      ),
    ),
  );
  const { result } = await visit(calendar);
  return { result, requests: await Promise.all(requests) };
}

test("reads a fortnight in calendar order in one Runtime request", async ({ local }) => {
  const { visit, runtime } = await local.site(station);
  await visit(async () => {
    await station.system.data.stays.create({ arrival: "2027-03-11", departure: "2027-03-14" });
    await station.system.data.stays.create(night(12));
    await station.system.data.stays.create(night(23));
  });

  const { result, requests } = await readCalendar(runtime.ask, "2027-03-10", 14);
  expect(result).toEqual([2, 1, 0, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1]);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ actor: "visitor", inQuery: true });
});

test("shares the availability request when the calendar also counts arrivals", async ({
  local,
}) => {
  const { visit: seed, runtime } = await local.site(station);
  await seed(() => station.system.data.stays.create(night(10)));
  const { visit, requests } = watchRequests(runtime.ask);
  const stays = station.system.data.stays;
  const calendar = query(() =>
    Promise.all(
      [night(10), night(11)].map((place) =>
        Promise.all([stays.left(place), stays.count({ where: { arrival: place.arrival } })]),
      ),
    ),
  );
  expect((await visit(calendar)).result).toEqual([
    [1, 1],
    [2, 0],
  ]);
  expect(await Promise.all(requests)).toHaveLength(3);
});

test("keeps each rule's answer and refuses only the invalid night", async ({ local }) => {
  const { visit } = await local.site(station);
  const { left } = station.data.stays;
  const { result } = await visit(async () => {
    await station.system.data.stays.create(night(10));
    return Promise.allSettled([
      left("beds", night(10)),
      left("permits"),
      left("beds", { ...night(11), departure: "2027-02-30" }),
      left("beds", night(12)),
      left("beds", night(10)),
    ]);
  });
  expect(result).toMatchObject([
    { status: "fulfilled", value: 1 },
    { status: "fulfilled", value: 11 },
    {
      status: "rejected",
      reason: { code: "invalid", collection: "stays", fields: { departure: expect.any(String) } },
    },
    { status: "fulfilled", value: 2 },
    { status: "fulfilled", value: 1 },
  ]);
});

const twoNights = () =>
  Promise.all([station.data.stays.left(night(10)), station.data.stays.left(night(11))]);

test("only the guest holding the last bed can resume checkout", async ({ local }) => {
  const { visit } = await local.site(station);
  await visit(() => station.system.data.stays.create(night(10)));
  const checkout = () =>
    station.payments.start({
      title: "One night",
      amount: money(12, "GBP"),
      creates: { stays: night(10) },
      returnTo: "/booked",
    });
  const holder = `__Host-pakshi-guest=${crypto.randomUUID()}`;
  const other = `__Host-pakshi-guest=${crypto.randomUUID()}`;
  const { result: first } = await visit(checkout, holder);
  const [mine, theirs] = await Promise.all([visit(twoNights, holder), visit(twoNights, other)]);
  expect(mine.result).toEqual([1, 2]);
  expect(theirs.result).toEqual([0, 2]);
  await expect(visit(checkout, other)).rejects.toMatchObject({ code: "full" });
  expect((await visit(checkout, holder)).result.url).toBe(first.url);
});

test("keeps visitor and business checks separate and sends both before a booking", async ({
  local,
}) => {
  const { runtime } = await local.site(station);
  const { visit, requests } = watchRequests(runtime.ask);
  const { result } = await visit(async () => {
    await Promise.all([
      station.data.stays.left(night(10)),
      station.system.data.stays.left(night(10)),
      station.system.data.stays.create(night(10)),
    ]);
    return twoNights();
  });
  expect(await Promise.all(requests)).toMatchObject([
    { actor: "visitor", input: { collection: "stays" } },
    { actor: "business", input: { collection: "stays" } },
    { call: "data.write" },
    { actor: "visitor", input: { collection: "stays" } },
  ]);
  expect(result).toEqual([1, 2]);
});

test("splits a calendar beyond the Runtime limit without losing the last night", async ({
  local,
}) => {
  const { visit, runtime } = await local.site(station);
  await visit(() => station.system.data.stays.create(night(10)));
  const { result, requests } = await readCalendar(runtime.ask, "2027-02-06", 33);
  expect(result).toHaveLength(33);
  expect(result.slice(-2)).toEqual([2, 1]);
  expect(requests).toHaveLength(2);
});
