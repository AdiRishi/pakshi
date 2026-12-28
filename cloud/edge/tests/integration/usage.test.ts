import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

it("accepts new workflows after the daily alarm clears expired usage", async () => {
  const usage = env.USAGE.getByName("walks");
  await usage.take("emails notice", 1, { most: 2, seconds: 0 });
  expect(await runDurableObjectAlarm(usage)).toBe(true);
  // Nothing is left to look at, so there is no other alarm.
  expect(await runDurableObjectAlarm(usage)).toBe(false);
  expect(await usage.openRuns(["walks_1"])).toBe(true);
});

it("reclaims forgotten workflow slots before enforcing the 2,000 run limit", async () => {
  const usage = env.USAGE.getByName("walks");
  const runs = Array.from({ length: 2_000 }, (_, id) => `walks_${id}`);
  expect(await usage.openRuns([...runs, "walks_one-more"])).toBe(false);
  // Cloudflare knows none of these any more, so they have ended without a word.
  expect(await usage.openRuns(["walks_a", "walks_b"])).toBe(true);
  expect(await usage.openRuns(runs)).toBe(true);
});
