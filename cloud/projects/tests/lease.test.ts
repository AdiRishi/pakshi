import { expect, it, onTestFinished, vi } from "vitest";

import { buildOf, openWalks } from "./project.ts";

// It has a file of its own, because it changes the time.
it("waits a minute for a run that died, and then goes on without it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one"));
  expect(await walks.dieAt(20, false)).toBe(true);
  expect(await walks.converge()).toMatchObject({ status: "later" });
  vi.setSystemTime(Date.now() + 61_000);
  expect(await walks.converge()).toMatchObject({ status: "done" });
});
