import { minute } from "@repo/definition/time";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";

import { askAsSite, openAsOwner, jobAttempts, openSite, siteOf } from "../support/studio.ts";
import { restart, site } from "../support/usage.ts";

const now = Date.UTC(2040, 0, 2, 12);
const school = siteOf({
  timeZone: "UTC",
  email: { from: "school@site.example", provider: "site" },
});

afterEach(() => {
  vi.useRealTimers();
  for (const key of ["VERSION", "JOBS_A_MINUTE", "HOSTED_REPORTING"])
    Reflect.deleteProperty(env, key);
});

async function wake() {
  using pending = await runInDurableObject(site(), (_, state) => vi.spyOn(state, "waitUntil"));
  await runDurableObjectAlarm(site());
  for (const [work] of pending.mock.calls) await work;
}

it("leaves a due site job waiting across a Runtime restart until its own minute resets", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now });
  // Fifty starts stay available for Pakshi's own jobs.
  Object.assign(env, { JOBS_A_MINUTE: "51" });
  const jobs = ["first", "second"].map((name) => ({ name, cron: "1 12 * * *" }));
  await openSite({ ...school, handlers: { ...school.handlers, jobs } });
  await wake();
  vi.setSystemTime(now + minute);
  await wake();
  expect(await jobAttempts()).toHaveLength(1);
  await restart(site());
  await wake();
  expect(await jobAttempts()).toHaveLength(1);
  vi.setSystemTime(now + 2 * minute);
  await wake();
  expect((await jobAttempts()).map(({ handler }) => handler).sort()).toEqual([
    "job:first",
    "job:second",
  ]);
});

it("reports standalone workflow attempts separately from Runtime jobs in Studio", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now });
  Object.assign(env, {
    VERSION: { id: crypto.randomUUID(), tag: "", timestamp: "2040-01-01T00:00:00Z" },
  });
  await openSite({
    ...school,
    handlers: { ...school.handlers, jobs: [{ name: "lesson", cron: "1 12 * * *" }] },
  });
  const owner = await openAsOwner();
  await askAsSite("workflows.attempted", { restart: false }, null);
  await askAsSite("workflows.attempted", { restart: true }, null);
  await wake();
  const before = await owner.call("staff.usage", { days: 1 });
  const jobs = before.meters.find(({ meter }) => meter === "jobs.started")?.today;
  expect.assert(jobs && "total" in jobs);
  vi.setSystemTime(now + minute);
  await wake();
  expect((await jobAttempts()).map(({ handler }) => handler)).toEqual(["job:lesson"]);
  const report = await owner.call("staff.usage", { days: 1 });
  const today = (name: string) => report.meters.find(({ meter }) => meter === name)?.today;
  expect(today("workflow.started")).toMatchObject({ total: 1 });
  expect(today("workflow.restarted")).toMatchObject({ total: 1 });
  expect(today("jobs.started")).toMatchObject({ total: (jobs.total ?? 0) + 1 });
});
