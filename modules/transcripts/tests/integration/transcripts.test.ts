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
  model.fail(1);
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

it("retries speech without timestamps instead of saving silence", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(5));
  model.replyWithoutTimings("row row");
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "writing", share: 0 });
  await site.tryAgain();
  expect(wordsIn((await site.look(recording)).lines)).toBe("row row");
});

it("finishes a silent recording without inventing subtitles", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(5));
  model.replyWithoutTimings("");
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "done", lines: [] });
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

it("submits the sound once when two workers pick up the same piece", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer, undefined, true);
  const recording = await site.upload(tape(20));
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "done" });
  expect(model.heardSeconds).toBe(20);
});

it("waits for the whole piece to fit in the rolling allowance and resumes at expiry", async () => {
  const start = Date.parse("2027-05-01T10:00:00Z");
  const model = pretendModel({ hoursADay: 0.01 });
  const clock = { now: start };
  const site = await openSite(model.layer, clock);
  const transcribe = async (seconds: number) => {
    const id = await site.upload(tape(seconds));
    await site.write(id);
    await site.settle();
    return id;
  };
  await transcribe(20);
  clock.now += 15 * 60_000;
  const waiting = await transcribe(17);
  expect(await site.look(waiting)).toMatchObject({ state: "writing", share: 0 });
  expect(await site.look(await transcribe(16))).toMatchObject({ state: "done" });
  await site.advanceTo(start + 86_400_000 - 1);
  expect(model.heardSeconds).toBe(36);
  await site.advanceTo(start + 86_400_000);
  expect(await site.look(waiting)).toMatchObject({ state: "done" });
  expect(model.heardSeconds).toBe(53);
});

it("discards a queued recording after replacement without paying to transcribe it", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(20));
  await site.write(recording);
  await site.replace(recording, tape(5));
  await site.settle();
  const result = await site.look(recording);
  expect(result.state).toBe("done");
  expect(wordsIn(result.lines)).toBe("row row");
  expect(model.heardSeconds).toBe(5);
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
  expect(answer.why).toContain("24 hours");
});

it("takes down the finished transcript while a replacement is transcribed", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(tape(5));
  await site.write(recording);
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe("row row");
  await site.replace(recording, tape(10));
  expect(await site.look(recording)).toMatchObject({ state: "writing", lines: [] });
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe("row row row row");
});

it("ignores a late model response after staff replace the recording", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(20));
  await site.write(recording);
  model.beforeNextReply(() => site.replace(recording, tape(5)));
  await site.settle();
  const after = await site.look(recording);
  expect(after.state).toBe("done");
  expect(wordsIn(after.lines)).toBe("row row");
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
