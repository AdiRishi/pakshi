import type { AudioService } from "@repo/module/runtime";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { site } from "../support/usage.ts";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 0, 2, 12) }));
afterEach(() => {
  vi.useRealTimers();
  for (const key of ["VERSION", "AI", "HOSTED_AUDIO"]) Reflect.deleteProperty(env, key);
});

async function transcribe() {
  await openSite(siteOf({ email: { from: "hello@site.example", provider: "site" } }));
  const owner = await openAsOwner();
  // Five seconds of mono PCM at 8 kHz, one byte per sample.
  const header = Uint8Array.fromBase64(
    "UklGRmScAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YUCcAAA=",
  );
  const { id: recording } = await owner.upload(
    new File([header, new Uint8Array(40_000).fill(128)], "lesson.wav", { type: "audio/wav" }),
    { accepts: { image: false, types: null, maxMb: null } },
  );
  await owner.call("transcripts.write", { recording });
  using pending = await runInDurableObject(site(), (_, state) => vi.spyOn(state, "waitUntil"));
  await runDurableObjectAlarm(site());
  for (const [work] of pending.mock.calls) await work;
  return { owner, recording };
}

const ai = {
  async run() {
    return { text: "" };
  },
};

it("shows standalone submitted seconds in Studio and the deployer report without recording names", async () => {
  Object.assign(env, {
    VERSION: { id: crypto.randomUUID(), tag: "", timestamp: "2040-01-01T00:00:00Z" },
    AI: ai,
  });
  const { owner, recording } = await transcribe();
  expect(await owner.call("transcripts.look", { recording })).toMatchObject({ state: "done" });
  const report = await owner.call("staff.usage", { days: 1 });
  expect(report.meters.find(({ meter }) => meter === "audio.submitted")?.today).toMatchObject({
    total: 5,
  });
  const response = await (await openDeployer()).post("/deploy/usage", JSON.stringify({ days: 1 }));
  expect(await response.json()).toEqual(report);
  expect(JSON.stringify(report)).not.toContain("lesson.wav");
});

it("waits without paying when a hosted Runtime has no meter", async () => {
  const started: string[] = [];
  Object.assign(env, {
    VERSION: { id: "release" },
    AI: {
      async run() {
        started.push("audio");
        return { text: "" };
      },
    },
  });
  const { owner, recording } = await transcribe();
  expect(await owner.call("transcripts.look", { recording })).toMatchObject({
    state: "writing",
    why: expect.stringContaining("limit"),
  });
  expect(started).toEqual([]);
});

it("uses the hosted submission even if its acknowledgement is lost", async () => {
  const submitted: number[] = [];
  const received: number[] = [];
  const host: AudioService = {
    async submit(seconds, _deadline, start) {
      submitted.push(seconds);
      await start();
      throw new Error("Reply lost");
    },
  };
  Object.assign(env, {
    VERSION: { id: "release" },
    HOSTED_AUDIO: host,
    AI: {
      async run(_model: string, { audio }: { audio: { body: ReadableStream } }) {
        received.push((await new Response(audio.body).bytes()).length);
        return { text: "" };
      },
    },
  });
  const { owner, recording } = await transcribe();
  expect(await owner.call("transcripts.look", { recording })).toMatchObject({ state: "done" });
  expect(submitted).toEqual([5]);
  expect(received).toEqual([40_044]);
});
