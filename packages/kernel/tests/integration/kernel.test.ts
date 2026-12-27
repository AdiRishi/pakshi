import { saveOutgoing } from "@repo/module/host";
import { Jobs, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { afterEach, assert, expect, it, vi } from "vitest";

import { listGivenUp, runTaken, takeJobs, type Taken } from "../../src/index.ts";
import { cookJob, openKitchen, rooms } from "../kitchen.ts";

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

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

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
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  expect(await kitchen.take()).toHaveLength(1);
  later(59);
  // For a minute, whoever took it is believed.
  expect(await kitchen.take()).toEqual([]);
  later(2);
  expect(await kitchen.take()).toEqual([]);
  later(20);
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["dal"]);

  await kitchen.ask("kitchen.order", { dish: "roti" });
  for (let hours = 0; hours < 24; hours += 0.5) {
    // The object ends during each of its eleven attempts, and then nobody makes another.
    for (const job of await kitchen.take()) if (job.attempts > 11) await kitchen.finish(job);
    later(1800);
  }
  expect(kitchen.cooked).toEqual(["dal"]);
  expect(await kitchen.waiting()).toEqual([]);
  expect(await kitchen.rows("SELECT payload, status, error FROM pakshi_jobs_failed")).toEqual([
    { payload: '{"dish":"roti"}', status: "failed", error: "It didn't end in time." },
  ]);
});

it("tries for almost six hours, and staff see the end of it", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  await kitchen.ask("kitchen.order", { dish: "roti" });
  kitchen.breakStove(true);
  const work = async (hours: number) => {
    for (let minutes = 0; minutes < hours * 60; minutes += 1) {
      await kitchen.work();
      later(60);
    }
  };
  await work(5);
  expect(await kitchen.rows("SELECT DISTINCT status FROM pakshi_jobs_failed")).toEqual([
    { status: "retrying" },
  ]);
  await work(1);
  expect(await kitchen.rows("SELECT status, attempts, error FROM pakshi_jobs_failed")).toEqual(
    Array.from({ length: 2 }, () => ({
      status: "failed",
      attempts: 11,
      error: "The stove is off.",
    })),
  );
  expect(await kitchen.waiting()).toEqual([]);
});

it("counts each requested delay without exhausting the retry budget", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.ask("kitchen.order", { dish: "dal" });
  for (let day = 1; day <= 12; day += 1) {
    kitchen.closeUntil(Date.UTC(2027, 0, 1 + day));
    await kitchen.work();
    later(3600);
    expect(await kitchen.take()).toEqual([]);
    vi.setSystemTime(Date.UTC(2027, 0, 1 + day));
  }
  kitchen.closeUntil(null);
  const [next] = await kitchen.take();
  assert.isDefined(next);
  expect(next.attempts).toBe(13);
  await kitchen.finish(next);
  expect(kitchen.cooked).toEqual(["dal"]);
});

it("lets the nine others go on when one job always ends the object", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  for (let dish = 0; dish < 10; dish += 1) await kitchen.order(`dish ${dish}`);
  for (let minutes = 0; minutes < 60; minutes += 1) {
    const jobs = await kitchen.take();
    const isDeadly = jobs.some(({ payload }) => JSON.stringify(payload).includes("dish 3"));
    if (!isDeadly) for (const job of jobs) await kitchen.finish(job);
    later(60);
  }
  expect(kitchen.cooked).toHaveLength(9);
});

it("holds up no job of Pakshi for the site's own code that was cut off", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.rows(`INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision)
    SELECT 'handler ' || value, 'site.run', '{}', 'v1', 0, value FROM json_each('[1,2,3,4,5,6,7,8]')`);
  expect(await kitchen.take()).toHaveLength(8);
  // The object ends, and each of the eight waits a while.
  later(61);
  expect(await kitchen.take()).toEqual([]);
  later(21);
  await kitchen.order("a receipt");
  const names = (await kitchen.take()).map(({ name }) => name);
  expect(names.toSorted()).toEqual(["kitchen.cook", "site.run"]);
  await kitchen.order("another receipt");
  expect(await kitchen.take()).toMatchObject([{ payload: { dish: "another receipt" } }]);
});

it("sends a code while all other places are taken, and has it only locked", async () => {
  const kitchen = await openKitchen();
  for (let dish = 0; dish < 12; dish += 1) await kitchen.order(`dish ${dish}`);
  const ten = { places: 10, left: 10 };
  expect(await kitchen.take({ both: ten })).toHaveLength(10);
  await kitchen.orderInSecret("a surprise");
  expect(JSON.stringify(await kitchen.rows("SELECT * FROM pakshi_jobs"))).not.toContain("surprise");
  const [secret, ...others] = await kitchen.take({ both: ten });
  expect(others).toEqual([]);
  if (secret) await kitchen.finish(secret);
  expect(kitchen.cooked).toEqual(["a surprise"]);
});

it("lets a service that doesn't answer hold up nobody else", async () => {
  const kitchen = await openKitchen();
  await kitchen.rows(`INSERT INTO pakshi_receivers (name, address)
    VALUES ('slow', 'https://slow.example/'), ('quick', 'https://quick.example/')`);
  const tell = (webhook: string, id: string) =>
    kitchen.run(
      Effect.flatMap(saveOutgoing({ id, webhook, event: null, data: {} }), (saving) =>
        Effect.all(saving),
      ),
    );
  for (let message = 0; message < 30; message += 1) await tell("slow", `slow ${message}`);
  await tell("quick", "quick");
  await kitchen.order("soup");
  const taken = await kitchen.take();
  const [soup, ...messages] = taken;
  expect(soup).toMatchObject({ payload: { dish: "soup" } });
  expect(messages.map(({ payload }) => payload)).toEqual(
    expect.arrayContaining([
      { id: "slow 0", webhook: "slow" },
      { id: "slow 1", webhook: "slow" },
      { id: "quick", webhook: "quick" },
    ]),
  );
  expect(messages).toHaveLength(3);
  expect(await kitchen.take()).toEqual([]);
});

const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
};

it("loses no job and leaves none behind, whatever happens and wherever the object ends", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  const { life } = kitchen;
  const wrong = [];
  for (let seed = 1; seed <= 150; seed += 1) {
    const next = random(seed);
    const story: string[] = [`seed ${seed}`];
    const wanted = new Set<string>();
    const newest = new Map<string, string>();
    let running: Awaited<ReturnType<typeof kitchen.take>>[number][] = [];
    let isRough = false;
    kitchen.cooked.length = 0;
    /** Everything that the object remembers is gone, and what the table says stays. */
    const end = () => {
      life.writes = Infinity;
      running = [];
      isRough = true;
      story.push("ends");
    };
    /** Does something that the end of the object can interrupt after any write. */
    const maybe = async (work: () => Promise<void>) => {
      if (next() < 0.15) life.writes = Math.floor(next() * 4);
      await work().catch(() => undefined);
      if (life.writes < Infinity) end();
    };
    for (let step = 0; step < 25; step += 1) {
      const dice = next();
      const dish = `${seed}-${step}`;
      if (dice < 0.25) {
        await kitchen.order(dish);
        wanted.add(dish);
        story.push(`orders ${dish}`);
      } else if (dice < 0.4) {
        const key = `key ${Math.floor(next() * 2)}`;
        await kitchen.order(dish, key);
        newest.set(key, dish);
        story.push(`orders ${dish} as ${key}`);
      } else if (dice < 0.6) {
        await maybe(async () => {
          running.push(...(await kitchen.take()));
        });
        story.push("takes");
      } else if (dice < 0.85) {
        const [job] = running.splice(Math.floor(next() * running.length), 1);
        const isBroken = next() < 0.3;
        isRough ||= isBroken;
        kitchen.breakStove(isBroken);
        if (job)
          await maybe(async () => {
            await kitchen.finish(job);
          });
        kitchen.breakStove(false);
        story.push(`${isBroken ? "fails" : "does"} ${JSON.stringify(job?.payload)}`);
      } else later(next() * 100);
    }
    for (const job of running) await kitchen.finish(job);
    for (let hours = 0; hours < 12 && (await kitchen.waiting()).length; hours += 0.5) {
      await kitchen.work();
      later(1800);
    }
    const lost = [...wanted, ...newest.values()].filter((dish) => !kitchen.cooked.includes(dish));
    const again = isRough ? 0 : kitchen.cooked.length - new Set(kitchen.cooked).size;
    const left = await kitchen.waiting();
    const seen = await kitchen.rows("SELECT * FROM pakshi_jobs_failed");
    if (lost.length || again || left.length || seen.length)
      wrong.push({ story: story.join(", "), lost, again, left, seen });
  }
  expect(wrong).toEqual([]);
}, 60_000);

it("keeps a replacement order when the original finishes", async () => {
  const kitchen = await openKitchen();
  await kitchen.order("dal", "table 4");
  const [original] = await kitchen.take();
  assert.isDefined(original);
  await kitchen.run(
    runTaken(original, () =>
      Jobs.use((jobs) =>
        Effect.flatten(jobs.save(cookJob, { dish: "roti" }, { key: "table 4" })),
      ).pipe(Effect.orDie),
    ),
  );
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["roti"]);
});

it("lets staff retry a failed replacement after the original order finishes late", async () => {
  const kitchen = await openKitchen();
  await kitchen.order("dal", "table 4");
  const [original] = await kitchen.take();
  assert.isDefined(original);
  const full = new Refusal({ code: "full", message: "The kitchen is full." });
  const replace = Effect.gen(function* () {
    yield* yield* (yield* Jobs).save(cookJob, { dish: "roti" }, { key: "table 4" });
    const [replacement] = yield* takeJobs(rooms);
    assert.isDefined(replacement);
    yield* runTaken(replacement, () => full);
  }).pipe(Effect.orDie);
  await kitchen.run(runTaken(original, () => replace));

  expect.soft(await kitchen.run(listGivenUp([]))).toMatchObject([{ what: "kitchen.cook" }]);
  await kitchen.run(Jobs.use((jobs) => jobs.runAgain([original.id])));
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["roti"]);
});

it("keeps the result of a retry when the original attempt outlives its lease", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  await kitchen.order("dal");
  const [original] = await kitchen.take();
  assert.isDefined(original);
  const full = new Refusal({ code: "full", message: "The kitchen is full." });
  let retry: Taken | undefined;
  const reclaim = Effect.gen(function* () {
    later(61);
    yield* takeJobs(rooms);
    later(21);
    [retry] = yield* takeJobs(rooms);
  }).pipe(Effect.orDie);
  await kitchen.run(runTaken(original, () => reclaim));
  assert.isDefined(retry);
  await kitchen.run(runTaken(retry, () => full));
  expect(await kitchen.run(listGivenUp([]))).toMatchObject([{ what: "kitchen.cook" }]);
});

it("retries the replacement even when its first attempt was interrupted", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const kitchen = await openKitchen();
  const refuse = async () => {
    const [job] = await kitchen.take();
    assert.isDefined(job);
    await kitchen.run(runTaken(job, () => new Refusal({ code: "full", message: "No room." })));
    return job.id;
  };
  await kitchen.order("dal", "table 4");
  await refuse();
  await kitchen.order("roti", "table 4");
  await kitchen.take();
  later(61);
  await kitchen.take();
  later(21);
  const failed = await refuse();

  await kitchen.run(Jobs.use((jobs) => jobs.runAgain([failed])));
  await kitchen.work();
  expect(kitchen.cooked).toEqual(["roti"]);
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
