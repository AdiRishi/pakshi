import { afterEach, expect, it, vi } from "vitest";

import { openKitchen } from "../kitchen.ts";

afterEach(() => vi.useRealTimers());

it("saves a change and its job together, or neither of them", async () => {
  const kitchen = await openKitchen();
  for (const dish of ["dal", "roti", "raita"]) await kitchen.ask("kitchen.order", { dish });
  expect(await kitchen.ask("kitchen.order", { dish: "kheer" })).toMatchObject({
    refused: { code: "full", message: "kitchen full" },
  });
  expect(kitchen.queue.map(({ payload }) => payload)).toEqual([
    { dish: "dal" },
    { dish: "roti" },
    { dish: "raita" },
  ]);
  expect(await kitchen.rows("SELECT dish FROM kitchen_orders")).toHaveLength(3);
  expect(await kitchen.rows("SELECT id FROM pakshi_jobs_saved")).toEqual([]);
});

it("names the property that a call doesn't have", async () => {
  const kitchen = await openKitchen();
  expect(await kitchen.ask("kitchen.order", { dish: "dal", spicy: 1 })).toMatchObject({
    refused: { code: "invalid", message: "spicy: Unknown property. Accepted: dish." },
  });
});

it("shows staff a failing job until it succeeds", async () => {
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  const message = kitchen.queue[0]!;
  kitchen.breakStove(true);
  expect(await kitchen.deliver({ message, attempts: 1, dead: false })).toBe(false);
  expect(await kitchen.rows("SELECT status, error FROM pakshi_jobs_failed")).toEqual([
    { status: "retrying", error: "The stove is off." },
  ]);
  const request = () => kitchen.rows("SELECT request FROM pakshi_jobs_failed");
  const first = await request();
  expect(await kitchen.deliver({ message, attempts: 2, dead: false })).toBe(false);
  // Studio shows it, and it finds every attempt in the log.
  expect(await request()).toEqual(first);
  kitchen.breakStove(false);
  expect(await kitchen.deliver({ message, attempts: 3, dead: false })).toBe(true);
  expect(kitchen.cooked).toEqual(["dal"]);
  expect(await kitchen.rows("SELECT id FROM pakshi_jobs_failed")).toEqual([]);
});

it("shows staff a job that never came to an end", async () => {
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  const message = kitchen.queue[0]!;
  // Each attempt was cut off, so none of them could say what went wrong.
  expect(await kitchen.deliver({ message, attempts: 1, dead: true })).toBe(true);
  expect(await kitchen.rows("SELECT id, payload, status, error FROM pakshi_jobs_failed")).toEqual([
    {
      id: message.id,
      payload: '{"dish":"dal"}',
      status: "failed",
      error: "It didn't end in time.",
    },
  ]);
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
  expect(kitchen.queue).toEqual([]);
  vi.setSystemTime(new Date("2027-01-01T03:30:00Z"));
  await Promise.all([kitchen.tick(daily), kitchen.tick(daily)]);
  await kitchen.tick(daily);
  expect(new Set(kitchen.queue.map(({ id }) => id)).size).toBe(1);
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
  const kitchen = await openKitchen();
  await expect(kitchen.activate(7)).rejects.toThrow("There is no release 7.");
  expect(kitchen.queue).toEqual([]);
  await kitchen.activate(1);
  const [message] = kitchen.queue;
  expect(kitchen.queue).toHaveLength(1);
  kitchen.breakStove(true);
  expect(await kitchen.deliver({ message: message!, attempts: 1, dead: false })).toBe(false);
  expect(await kitchen.rows("SELECT error FROM pakshi_jobs_failed")).toEqual([
    { error: "The sign is stuck." },
  ]);
  kitchen.breakStove(false);
  expect(await kitchen.deliver({ message: message!, attempts: 2, dead: false })).toBe(true);
  expect(kitchen.cooked).toEqual(["sign for A kitchen"]);
});
