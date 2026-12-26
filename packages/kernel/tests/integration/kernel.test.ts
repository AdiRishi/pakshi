import { afterEach, expect, it, vi } from "vitest";

import { openKitchen } from "../kitchen.ts";

afterEach(() => vi.useRealTimers());

it("saves a change and its job together, or neither of them", async () => {
  const kitchen = await openKitchen();
  for (const dish of ["dal", "roti", "raita"]) await kitchen.ask("kitchen.order", { dish });
  expect(await kitchen.ask("kitchen.order", { dish: "kheer" })).toMatchObject({
    refused: { code: "full", message: "kitchen full" },
  });
  expect((await kitchen.waiting()).map(({ payload }) => payload)).toEqual([
    '{"dish":"dal"}',
    '{"dish":"roti"}',
    '{"dish":"raita"}',
  ]);
  expect(await kitchen.rows("SELECT dish FROM kitchen_orders")).toHaveLength(3);
});

it("names the property that a call doesn't have", async () => {
  const kitchen = await openKitchen();
  expect(await kitchen.ask("kitchen.order", { dish: "dal", spicy: 1 })).toMatchObject({
    refused: { code: "invalid", message: "spicy: Unknown property. Accepted: dish." },
  });
});

it("tries a failing job again later, and shows it to staff until it succeeds", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  kitchen.breakStove(true);
  await kitchen.work();
  expect(await kitchen.rows("SELECT status, error FROM pakshi_jobs_failed")).toEqual([
    { status: "retrying", error: "The stove is off." },
  ]);
  const request = () => kitchen.rows("SELECT request FROM pakshi_jobs_failed");
  const first = await request();
  vi.setSystemTime(new Date("2027-01-01T00:00:20Z"));
  await kitchen.work();
  // Studio shows it, and it finds every attempt in the log.
  expect(await request()).toEqual(first);
  kitchen.breakStove(false);
  await kitchen.work();
  expect(kitchen.cooked).toEqual([]);
  vi.setSystemTime(new Date("2027-01-01T00:01:00Z"));
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["dal"]);
  expect(await kitchen.rows("SELECT id FROM pakshi_jobs_failed")).toEqual([]);
  expect(await kitchen.waiting()).toEqual([]);
});

it("does a job again that was cut off when the object ended, but not for ever", async () => {
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  await kitchen.take("first");
  // The same life of the object still does it.
  await kitchen.work("first");
  expect(kitchen.cooked).toEqual([]);
  await kitchen.work("second");
  expect(kitchen.cooked).toEqual(["dal"]);

  await kitchen.ask("kitchen.order", { dish: "roti" });
  for (let life = 0; life < 10; life++) await kitchen.take(`cut off ${life}`);
  await kitchen.work("last");
  expect(kitchen.cooked).toEqual(["dal"]);
  expect(await kitchen.rows("SELECT payload, status, error FROM pakshi_jobs_failed")).toEqual([
    { payload: '{"dish":"roti"}', status: "failed", error: "It didn't end in time." },
  ]);
  expect(await kitchen.waiting()).toEqual([]);
});

it("keeps a job that is saved again while it runs", async () => {
  const kitchen = await openKitchen();
  await kitchen.askAgain("cold");
  const [cold] = await kitchen.take();
  await kitchen.askAgain("warm");
  if (cold) await kitchen.finish(cold);
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["cold", "warm"]);
});

it("starts a scheduled job once, in the site's time zone", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  const daily = {
    name: "clean",
    job: "kitchen.cook",
    payload: { dish: "nothing" },
    cron: "0 9 * * *",
    timeZone: "Asia/Kolkata",
  };
  await kitchen.tick(daily);
  // Nine in the morning in Kolkata is 03:30 UTC.
  vi.setSystemTime(new Date("2027-01-01T03:29:00Z"));
  await kitchen.tick(daily);
  expect(await kitchen.waiting()).toEqual([]);
  vi.setSystemTime(new Date("2027-01-01T03:30:00Z"));
  await Promise.all([kitchen.tick(daily), kitchen.tick(daily)]);
  await kitchen.tick(daily);
  expect(await kitchen.waiting()).toHaveLength(1);
});

it("refuses a schedule that nobody can read, and goes on with the others", async () => {
  const kitchen = await openKitchen();
  const typo = {
    name: "typo",
    job: "kitchen.cook",
    payload: { dish: "nothing" },
    cron: "every day",
    timeZone: "Asia/Kolkata",
  };
  await kitchen.ask("kitchen.order", { dish: "dal" });
  await kitchen.tick(typo, { ...typo, name: "clean", cron: "0 9 * * *" });
  expect(await kitchen.rows("SELECT name FROM pakshi_schedules")).toEqual([{ name: "clean" }]);
});

it("lets a module follow each release that goes live, and tries again after a failure", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await expect(kitchen.activate(7)).rejects.toThrow("There is no release 7.");
  expect(await kitchen.waiting()).toEqual([]);
  await kitchen.activate(1);
  expect(await kitchen.waiting()).toHaveLength(1);
  kitchen.breakStove(true);
  await kitchen.work();
  expect(await kitchen.rows("SELECT error FROM pakshi_jobs_failed")).toEqual([
    { error: "The sign is stuck." },
  ]);
  kitchen.breakStove(false);
  vi.setSystemTime(new Date("2027-01-01T00:00:20Z"));
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["sign for A kitchen"]);
});
