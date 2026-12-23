import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import {
  defineHandler,
  InvalidJobsConfig,
  type JobsOptions,
  makeJobs,
  Schedule,
  ScheduleEvent,
} from "../../src/index.ts";

const weekly = {
  name: "weekly-groups",
  handler: "send-report",
  version: 1,
  cron: "0 9 * * MON",
  timezone: "Europe/London",
} satisfies Schedule;

type Release = Partial<Omit<JobsOptions, "db">>;

const at = (iso: string) => TestClock.setTime(Date.parse(iso));

it("the release schema rejects invalid cron fields and unknown zones before activation", () => {
  const valid = Schema.is(Schedule);
  expect(valid(weekly)).toBe(true);
  expect(valid({ ...weekly, cron: "0 25 * * MON" })).toBe(false);
  expect(valid({ ...weekly, cron: "0 9 31 FEB *" })).toBe(false);
  expect(valid({ ...weekly, cron: "0 9 29 FEB *" })).toBe(true);
  expect(valid({ ...weekly, timezone: "Europe/Nowhere" })).toBe(false);
  expect(valid({ ...weekly, timezone: "GMT+05:30" })).toBe(false);
});

it("a schedule event must identify its intended time in UTC", () => {
  const valid = Schema.is(ScheduleEvent);
  const payload = { name: weekly.name, timezone: weekly.timezone, manual: false };
  expect(valid({ ...payload, scheduledAt: "2026-03-23T09:00:00.000Z" })).toBe(true);
  expect(valid({ ...payload, scheduledAt: "2026-03-23T09:00" })).toBe(false);
  expect(valid({ ...payload, scheduledAt: "unknown" })).toBe(false);
});

const setup = Effect.fnUntraced(function* (options: Release = {}) {
  const reports: ScheduleEvent[] = [];
  const handler = defineHandler({
    name: weekly.handler,
    version: 1,
    schema: ScheduleEvent,
    run: ({ payload }) =>
      Effect.sync(() => {
        reports.push(payload);
      }),
  });
  const worker = (changes: Release = {}) =>
    makeJobs({
      db: env.DB,
      environmentId: "walks",
      revision: "spring",
      preview: false,
      handlers: [handler],
      schedules: [weekly],
      ...options,
      ...changes,
    });
  const jobs = worker();
  yield* jobs.initialize();
  yield* jobs.configure();
  return { worker, jobs, reports };
});

it.effect("a delayed activation cannot revive a retired schedule or take its queued work", () =>
  Effect.gen(function* () {
    const { worker, jobs, reports } = yield* setup();
    yield* jobs.configure(2);
    expect(yield* jobs.trigger(weekly.name, "first")).toBe(true);
    const retired = worker({ revision: "winter", schedules: [], handlers: [] });
    yield* retired.configure(3);
    yield* jobs.configure(2);
    expect(yield* jobs.trigger(weekly.name, "late")).toBe(false);
    yield* jobs.drain();
    expect(yield* retired.list()).toMatchObject([{ status: "paused", attempts: 0 }]);

    const rollback = worker({ revision: "spring-again" });
    yield* rollback.configure(4);
    yield* retired.configure(3);
    yield* jobs.drain();
    expect(reports).toEqual([]);
    yield* rollback.drain();
    expect(reports).toMatchObject([{ name: "weekly-groups", manual: true }]);
  }),
);

it.effect(
  "a new release recovers a missed Monday and keeps 09:00 local after the clocks change",
  () =>
    Effect.gen(function* () {
      yield* at("2026-03-22T12:00Z");
      const { worker, jobs, reports } = yield* setup();
      yield* at("2026-03-30T07:59Z");
      const current = worker({ revision: "summer" });
      yield* current.configure();
      expect(yield* jobs.tick()).toEqual({ processed: 0, more: false });
      expect(yield* jobs.trigger(weekly.name, "obsolete")).toBe(false);
      expect(yield* current.tick()).toEqual({ processed: 1, more: false });
      yield* at("2026-03-30T08:00Z");
      yield* current.tick();
      yield* current.drain();
      expect(reports).toEqual([
        {
          name: weekly.name,
          timezone: weekly.timezone,
          scheduledAt: "2026-03-23T09:00:00.000Z",
          manual: false,
        },
        {
          name: weekly.name,
          timezone: weekly.timezone,
          scheduledAt: "2026-03-30T08:00:00.000Z",
          manual: false,
        },
      ]);
    }),
);

it.effect("concurrent ticks deliver only the first occurrence of a repeated local minute", () =>
  Effect.gen(function* () {
    yield* at("2026-11-01T04:00Z");
    const { jobs, worker, reports } = yield* setup({
      schedules: [{ ...weekly, cron: "30 1 * * *", timezone: "America/New_York" }],
    });
    yield* at("2026-11-01T05:30Z");
    yield* Effect.all([jobs.tick(), worker().tick()], { concurrency: "unbounded" });
    yield* at("2026-11-01T06:30Z");
    yield* worker().tick();
    yield* jobs.drain();
    expect(reports).toMatchObject([{ scheduledAt: "2026-11-01T05:30:00.000Z" }]);
    yield* at("2026-11-02T06:30Z");
    yield* jobs.tick();
    yield* jobs.drain();
    expect(reports.at(-1)?.scheduledAt).toBe("2026-11-02T06:30:00.000Z");
  }),
);

it.effect(
  "a missing spring minute is skipped instead of shifting the job to a different hour",
  () =>
    Effect.gen(function* () {
      yield* at("2026-03-08T05:00Z");
      const { jobs, reports } = yield* setup({
        schedules: [{ ...weekly, cron: "30 2 * * *", timezone: "America/New_York" }],
      });
      yield* at("2026-03-08T07:30Z");
      expect(yield* jobs.tick()).toEqual({ processed: 0, more: false });
      yield* at("2026-03-09T06:30Z");
      yield* jobs.tick();
      yield* jobs.drain();
      expect(reports).toMatchObject([{ scheduledAt: "2026-03-09T06:30:00.000Z" }]);
    }),
);

it.effect("a half-hour gap still allows the later matching minute in that hour", () =>
  Effect.gen(function* () {
    yield* at("2026-10-03T15:00Z");
    const { jobs, reports } = yield* setup({
      schedules: [{ ...weekly, cron: "15,35 2 * * *", timezone: "Australia/Lord_Howe" }],
    });
    yield* at("2026-10-03T15:45Z");
    yield* jobs.tick();
    yield* jobs.drain();
    expect(reports).toMatchObject([{ scheduledAt: "2026-10-03T15:35:00.000Z" }]);
  }),
);

it.effect("previews run only an explicit idempotent trigger for a declared schedule", () =>
  Effect.gen(function* () {
    yield* at("2026-03-22T12:00Z");
    const { worker, jobs, reports } = yield* setup({ preview: true });
    yield* at("2026-03-30T10:00Z");
    yield* jobs.tick();
    yield* worker({ preview: false }).tick();
    expect(yield* jobs.list()).toEqual([]);
    expect(yield* jobs.trigger("unknown", "try")).toBe(false);
    expect(yield* jobs.trigger(weekly.name, "try")).toBe(true);
    yield* TestClock.adjust("1 day");
    expect(yield* worker().trigger(weekly.name, "try")).toBe(false);
    yield* jobs.drain();
    expect(reports).toEqual([
      {
        name: weekly.name,
        timezone: weekly.timezone,
        manual: true,
        scheduledAt: "2026-03-30T10:00:00.000Z",
      },
    ]);
  }),
);

it.effect("switching to preview pauses automatic deliveries already waiting in the outbox", () =>
  Effect.gen(function* () {
    yield* at("2026-03-22T12:00Z");
    const { worker, jobs, reports } = yield* setup();
    yield* at("2026-03-23T09:00Z");
    yield* jobs.tick();
    const preview = worker({ preview: true, revision: "preview" });
    yield* preview.configure();
    yield* preview.trigger(weekly.name, "manual");
    yield* preview.drain();
    expect(reports).toMatchObject([{ manual: true }]);
    expect(yield* preview.list({ status: "paused" })).toMatchObject([{ attempts: 0 }]);
    yield* jobs.configure();
    yield* jobs.drain();
    expect(reports).toMatchObject([{ manual: true }, { manual: false }]);
  }),
);

it.effect("two names can share one handler and changing a zone changes the next UTC run", () =>
  Effect.gen(function* () {
    yield* at("2026-03-22T12:00Z");
    const { worker, jobs, reports } = yield* setup();
    const kathmandu = { ...weekly, timezone: "Asia/Kathmandu" };
    const current = worker({
      revision: "moved",
      schedules: [kathmandu, { ...kathmandu, name: "attendance" }],
    });
    yield* current.configure();
    yield* at("2026-03-23T03:15Z");
    yield* current.tick();
    yield* at("2026-03-23T09:00Z");
    yield* jobs.tick();
    yield* current.tick();
    yield* current.drain();
    expect(reports).toMatchObject([
      { name: "attendance", scheduledAt: "2026-03-23T03:15:00.000Z" },
      { name: weekly.name, scheduledAt: "2026-03-23T03:15:00.000Z" },
    ]);
  }),
);

it.effect("a failed schedule update rolls back the delivery and retries the original time", () =>
  Effect.gen(function* () {
    yield* at("2026-03-22T12:00Z");
    const { worker, jobs, reports } = yield* setup();
    yield* Effect.promise(() =>
      env.DB.prepare(`CREATE TRIGGER fail_advance BEFORE UPDATE ON job_schedules
      BEGIN SELECT RAISE(ABORT, 'write failed'); END`).run(),
    );
    yield* at("2026-03-23T09:00Z");
    expect(Exit.isFailure(yield* Effect.exit(jobs.tick()))).toBe(true);
    expect(yield* jobs.list()).toEqual([]);
    yield* Effect.promise(() => env.DB.prepare("DROP TRIGGER fail_advance").run());
    yield* TestClock.adjust("2 hours");
    yield* worker().tick();
    yield* jobs.drain();
    expect(reports).toMatchObject([{ scheduledAt: "2026-03-23T09:00:00.000Z" }]);
  }),
);

it.effect(
  "a clock rewind and redeclaration cannot replay an already delivered local occurrence",
  () =>
    Effect.gen(function* () {
      yield* at("2026-03-22T12:00Z");
      const { worker, jobs, reports } = yield* setup();
      yield* at("2026-03-23T09:00Z");
      yield* jobs.tick();
      yield* jobs.drain();
      const removed = worker({ revision: "removed", schedules: [] });
      yield* removed.configure();
      expect(yield* removed.trigger(weekly.name, "missing")).toBe(false);

      yield* at("2026-03-23T08:00Z");
      yield* jobs.configure();
      yield* at("2026-03-23T10:00Z");
      yield* jobs.tick();
      yield* jobs.drain();
      expect(reports).toMatchObject([{ scheduledAt: "2026-03-23T09:00:00.000Z" }]);

      yield* at("2026-03-30T08:00Z");
      yield* jobs.tick();
      yield* jobs.drain();
      expect(reports).toHaveLength(2);
    }),
);

it.effect("catch-up is bounded and resumes at the next missed minute after restart", () =>
  Effect.gen(function* () {
    yield* at("2026-03-23T08:59Z");
    const { worker, jobs, reports } = yield* setup({
      schedules: [{ ...weekly, cron: "* * * * MON-FRI" }],
    });
    yield* at("2026-03-23T09:11Z");
    expect(yield* jobs.tick()).toEqual({ processed: 10, more: true });
    const restarted = worker();
    yield* restarted.configure();
    expect(yield* restarted.tick()).toEqual({ processed: 2, more: false });
    yield* restarted.drain();
    yield* jobs.drain();
    expect(reports).toHaveLength(12);
    expect(reports[0]?.scheduledAt).toBe("2026-03-23T09:00:00.000Z");
    expect(reports[10]?.scheduledAt).toBe("2026-03-23T09:10:00.000Z");
    expect(reports[11]?.scheduledAt).toBe("2026-03-23T09:11:00.000Z");
  }),
);

it.effect.each([
  { reason: "six fields", schedules: [{ ...weekly, cron: "0 0 9 * * MON" }] },
  { reason: "unknown weekday", schedules: [{ ...weekly, cron: "0 9 * * XYZ" }] },
  { reason: "impossible date", schedules: [{ ...weekly, cron: "0 9 31 FEB *" }] },
  { reason: "unknown zone", schedules: [{ ...weekly, timezone: "Europe/Nowhere" }] },
  { reason: "numeric offset", schedules: [{ ...weekly, timezone: "+01:00" }] },
  { reason: "duplicate name", schedules: [weekly, weekly] },
  { reason: "missing handler", schedules: [{ ...weekly, version: 2 }] },
])("rejects $reason before changing any active schedule", ({ schedules }) =>
  Effect.gen(function* () {
    yield* at("2026-03-22T12:00Z");
    const { worker, jobs, reports } = yield* setup();
    const invalid = worker({ revision: "invalid", schedules });
    expect(yield* Effect.flip(invalid.configure())).toBeInstanceOf(InvalidJobsConfig);
    yield* at("2026-03-23T09:00Z");
    yield* jobs.tick();
    yield* jobs.drain();
    expect(reports).toMatchObject([{ scheduledAt: "2026-03-23T09:00:00.000Z" }]);
  }),
);
