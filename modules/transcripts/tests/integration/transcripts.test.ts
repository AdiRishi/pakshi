import { expect, it } from "vitest";

import {
  camera,
  film,
  fragments,
  half,
  joinedTalk,
  mixedUp,
  mute,
  talk,
  tape,
} from "../recordings.ts";
import { noModel, openSite, pretendModel } from "../site.ts";

/** In every recording here, somebody says a word every 2.5 seconds, for 205 seconds. */
const everyWord = Array.from({ length: 82 }, () => "row").join(" ");
const wordsIn = (lines: readonly { readonly text: string }[]) =>
  lines.map(({ text }) => text).join(" ");
/** How far a line is from the time of a word. */
const lateness = ({ at }: { readonly at: number }) => Math.abs(at - Math.round(at / 2.5) * 2.5);

// The queue brings each job twice in these tests.
it.each([
  ["a film", film],
  ["an MP3", talk],
  ["an MP3 with a cover in its middle", joinedTalk],
  ["a WAV", tape],
])("writes down %s piece by piece, with every word once and at its time", async (_, make) => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(await make());
  expect(await site.look(recording)).toMatchObject({ state: "none", why: null });
  expect(await site.write(recording)).toMatchObject({ state: "writing", share: 0 });
  await site.settle();
  const { state, lines } = await site.look(recording);
  expect(state).toBe("done");
  expect(wordsIn(lines)).toBe(everyWord);
  expect(Math.max(...lines.map(lateness))).toBeLessThan(0.5);
});

it("hears all of a language that the model has too little room for", async () => {
  const site = await openSite(pretendModel({ room: 15 }).layer);
  const recording = await site.upload(await film());
  await site.write(recording);
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe(everyWord);
});

it("tells staff that Cloudflare didn't answer, and goes on by itself where it stopped", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(await film());
  model.fail(2);
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "writing",
    why: "Cloudflare could not listen to it.",
  });
  await site.tryAgain();
  const { state, lines } = await site.look(recording);
  expect(state).toBe("done");
  expect(wordsIn(lines)).toBe(everyWord);
});

it("stops saying that it tries again once nobody does", async () => {
  const model = pretendModel();
  const clock = { now: Date.parse("2027-05-01T10:00:00Z") };
  const site = await openSite(model.layer, clock);
  const recording = await site.upload(await film());
  model.fail(1000);
  await site.write(recording);
  await site.settle();
  clock.now += 24 * 3_600_000;
  expect(await site.look(recording)).toMatchObject({ state: "failed" });
});

it.each([
  ["a film without sound", mute, "This film has no sound."],
  ["half of a film", half, "The end of this file is missing"],
  ["a damaged film", mixedUp, "It may be damaged."],
  ["a film from a camera", camera, "The sound in this file isn't AAC."],
  ["what a screen recorder wrote", fragments, "This MP4 was recorded in fragments"],
  [
    "a long recording that it can't cut",
    () => new File([new Uint8Array(6_000_000)], "choir.ogg", { type: "audio/ogg" }),
    "Export it again as MP4 with AAC sound, or as MP3.",
  ],
])("says why it can't write down %s", async (_, make, why) => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(await make());
  await site.write(recording);
  await site.settle();
  const answer = await site.look(recording);
  expect(answer.state).toBe("failed");
  expect(answer.why).toContain(why);
});

it("waits for the next day when a site has used up its hours", async () => {
  const start = Date.parse("2027-05-01T10:00:00Z");
  const site = await openSite(pretendModel({ hoursADay: 0.07 }).layer, { now: start });
  const recording = await site.upload(await film());
  await site.write(recording);
  await site.settle();
  const waiting = await site.look(recording);
  expect(waiting.state).toBe("writing");
  expect(waiting.why).toContain("It goes on tomorrow.");
  await site.advanceTo(start + 26 * 3_600_000);
  expect(await site.look(recording)).toMatchObject({ state: "done" });
});

it("counts what a site has heard, also when its recording is deleted", async () => {
  const site = await openSite(pretendModel({ hoursADay: 0.04 }).layer);
  const first = await site.upload(await film());
  await site.write(first);
  await site.settle();
  await site.deleteForever(first);
  const second = await site.upload(await talk());
  await site.write(second);
  await site.settle();
  const answer = await site.look(second);
  expect(answer).toMatchObject({ state: "writing", share: 0 });
  expect(answer.why).toContain("It goes on tomorrow.");
});

it("writes down what is said in the recording that replaced another, and forgets the first", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(await film());
  await site.write(recording);
  await site.settle();
  const before = await site.look(recording);
  await site.replace(recording, await talk());
  expect(await site.look(recording)).toMatchObject({ state: "writing", lines: [] });
  await site.settle();
  const after = await site.look(recording);
  expect(after.state).toBe("done");
  expect(after.lines.length).toBeGreaterThan(0);
  expect(after.lines).not.toEqual(before.lines);
});

it("shows what is said only to staff who can see the entry", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(await film());
  await expect(site.look(recording, { permissions: ["people.read"] })).rejects.toMatchObject({
    code: "not_found",
  });
});

it("says on a computer without Workers AI that it can't listen there", async () => {
  const site = await openSite(noModel);
  const recording = await site.upload(await film());
  expect((await site.look(recording)).why).toContain("can't listen on this computer");
  await expect(site.write(recording)).rejects.toMatchObject({ code: "condition" });
});
