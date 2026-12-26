import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

it("counts the emails of a day for each project", async () => {
  const take = (project = "walks") =>
    env.USAGE.getByName(project).take("emails notice", 1, { most: 2, seconds: 24 * 60 * 60 });
  expect([await take(), await take(), await take()]).toEqual([null, null, expect.any(Number)]);
  expect(await take("songs")).toBeNull();
});

it("goes on counting after it has forgotten a quiet day", async () => {
  const usage = env.USAGE.getByName("walks");
  await usage.take("emails notice", 1, { most: 2, seconds: 0 });
  expect(await runDurableObjectAlarm(usage)).toBe(true);
  // Nothing is left to look at, so there is no other alarm.
  expect(await runDurableObjectAlarm(usage)).toBe(false);
  expect(await usage.openRuns(["walks_1"])).toBe(true);
});

it("lets a project have so many runs of workflows open, until some have ended", async () => {
  const usage = env.USAGE.getByName("walks");
  const runs = Array.from({ length: 2_000 }, (_, id) => `walks_${id}`);
  expect(await usage.openRuns([...runs, "walks_one-more"])).toBe(false);
  // Cloudflare knows none of these any more, so they have ended without a word.
  expect(await usage.openRuns(["walks_a", "walks_b"])).toBe(true);
  expect(await usage.openRuns(runs)).toBe(true);
});
