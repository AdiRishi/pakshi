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

/** The four 205-second samples have one simulated word every 2.5 seconds. */
const everyWord = Array.from({ length: 82 }, () => "row").join(" ");
const wordsIn = (lines: readonly { readonly text: string }[]) =>
  lines.map(({ text }) => text).join(" ");

it.each([
  ["a film", film],
  ["an MP3", talk],
  ["an MP3 with a cover in its middle", joinedTalk],
  ["a WAV", tape],
])("covers all 205 seconds of %s without missing or overlapping cues", async (_, make) => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(await make());
  expect(await site.look(recording)).toMatchObject({ state: "none", why: null });
  expect(await site.write(recording)).toMatchObject({ state: "writing", share: 0 });
  await site.settle();
  const { state, lines } = await site.look(recording);
  expect(state).toBe("done");
  expect(wordsIn(lines)).toBe(everyWord);
  let seconds = 0;
  for (const line of lines) {
    expect(Math.abs(line.at - seconds)).toBeLessThan(0.5);
    seconds += line.text.split(" ").length * 2.5;
    expect(Math.abs(line.end - seconds)).toBeLessThan(0.5);
  }
});

it("resumes at the first cut-off word and keeps the original cue times", async () => {
  const site = await openSite(pretendModel({ room: 15 }).layer);
  const speech = "The old school opens its doors again in May after six months of repairs";
  const recording = await site.upload(tape(35, speech));
  await site.write(recording);
  await site.settle();
  const { state, lines } = await site.look(recording);
  expect(state).toBe("done");
  expect(wordsIn(lines)).toBe(speech);
  expect(lines).toContainEqual({ at: 12.5, end: 22.5, text: "doors again in May" });
  expect(lines.at(-1)).toEqual({ at: 25, end: 35, text: "six months of repairs" });
});

it("keeps completed speech when a later piece fails and resumes without repeating it", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const speech =
    "We meet each morning at the old school " +
    "where the children grow tomatoes in the garden " +
    "and the teachers read stories to the class " +
    "before we take the boat across the river " +
    "to visit the market and buy fresh bread";
  const recording = await site.upload(tape(100, speech));
  await site.write(recording);
  await site.work();
  const progress = await site.look(recording);
  expect(progress.share).toBeGreaterThan(0);
  expect(progress.share).toBeLessThan(1);
  model.loseNextReply();
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "writing",
    share: progress.share,
    why: expect.stringMatching(/\S/u),
    lines: [],
  });
  await site.tryAgain();
  const { state, lines } = await site.look(recording);
  expect(state).toBe("done");
  expect(wordsIn(lines)).toBe(speech);
  expect(lines.at(-1)).toEqual({ at: 90, end: 100, text: "and buy fresh bread" });
});

it("retries speech without timestamps instead of saving silence", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(5, "Welcome back"));
  model.replyWithoutTimings("Welcome back");
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "writing", share: 0 });
  await site.tryAgain();
  expect(wordsIn((await site.look(recording)).lines)).toBe("Welcome back");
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

it("lets staff restart a stalled transcription after automatic retries stop", async () => {
  const model = pretendModel();
  const clock = { now: Date.parse("2027-05-01T10:00:00Z") };
  const site = await openSite(model.layer, clock);
  const recording = await site.upload(tape(5, "Welcome home"));
  model.loseNextReply();
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "writing" });
  clock.now += 24 * 3_600_000;
  expect(await site.look(recording)).toMatchObject({ state: "failed" });
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "done",
    lines: [{ text: "Welcome home" }],
  });
});

it.each([
  ["a film without sound", mute, /no sound/iu],
  ["an incomplete film", half, /upload.*whole/iu],
  ["a damaged film", mixedUp, /damaged/iu],
  ["a camera recording with PCM audio", camera, /isn't AAC/iu],
  ["a fragmented screen recording", fragments, /fragment/iu],
  [
    "a long recording that it can't cut",
    () => new File([new Uint8Array(6_000_000)], "choir.ogg", { type: "audio/ogg" }),
    /export.*MP3/iu,
  ],
])("says why it can't write down %s", async (_, make, why) => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(await make());
  await site.write(recording);
  await site.settle();
  const answer = await site.look(recording);
  expect(answer.state).toBe("failed");
  expect(answer.why).toMatch(why);
  expect(model.submittedSeconds).toBe(0);
});

it("submits the sound once when two workers pick up the same piece", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer, undefined, true);
  const recording = await site.upload(tape(20));
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({ state: "done" });
  expect(model.submittedSeconds).toBe(20);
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
  expect(model.submittedSeconds).toBe(36);
  await site.advanceTo(start + 86_400_000);
  expect(await site.look(waiting)).toMatchObject({ state: "done" });
  expect(model.submittedSeconds).toBe(53);
});

it("resumes automatically when the provider's allowance returns", async () => {
  const start = Date.parse("2027-05-01T10:00:00Z");
  const model = pretendModel();
  const site = await openSite(model.layer, { now: start });
  const recording = await site.upload(tape(5, "Morning lesson"));
  model.beforeNextReply(async () => {
    throw new Error("3036: Free daily allocation exceeded");
  });
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "writing",
    share: 0,
    why: expect.stringMatching(/\S/u),
  });
  await site.advanceTo(start + 3_600_000);
  expect(await site.look(recording)).toMatchObject({
    state: "done",
    lines: [{ text: "Morning lesson" }],
  });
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
  expect(model.submittedSeconds).toBe(5);
});

it("keeps a deleted recording's usage until its reservation expires", async () => {
  const start = Date.parse("2027-05-01T10:00:00Z");
  const model = pretendModel({ hoursADay: 0.01 });
  const site = await openSite(model.layer, { now: start });
  const first = await site.upload(tape(30));
  await site.write(first);
  await site.settle();
  await site.deleteForever(first);
  await expect(site.look(first)).rejects.toMatchObject({ code: "not_found" });
  const second = await site.upload(tape(10, "See you next week"));
  await site.write(second);
  await site.settle();
  expect(await site.look(second)).toMatchObject({ state: "writing", share: 0 });
  expect(model.submittedSeconds).toBe(30);
  await site.advanceTo(start + 86_400_000);
  expect(await site.look(second)).toMatchObject({
    state: "done",
    lines: [{ text: "See you next week" }],
  });
  expect(model.submittedSeconds).toBe(40);
});

it("charges submitted audio even when the model reply is lost", async () => {
  const start = Date.parse("2027-05-01T10:00:00Z");
  const model = pretendModel({ hoursADay: 0.01 });
  const site = await openSite(model.layer, { now: start });
  const recording = await site.upload(tape(20));
  model.loseNextReply();
  await site.write(recording);
  await site.settle();
  await site.tryAgain();
  expect(await site.look(recording)).toMatchObject({ state: "writing", share: 0 });
  expect(model.submittedSeconds).toBe(20);
  await site.advanceTo(start + 86_400_000);
  expect(await site.look(recording)).toMatchObject({ state: "done" });
  expect(model.submittedSeconds).toBe(40);
});

it("fails a piece that cannot fit even in a fresh daily allowance", async () => {
  const model = pretendModel({ hoursADay: 0.01 });
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(37));
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "failed",
    share: 0,
    why: expect.stringMatching(/\S/u),
  });
  expect(model.submittedSeconds).toBe(0);
});

it("takes down the finished transcript while a replacement is transcribed", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(tape(5, "Last week"));
  await site.write(recording);
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe("Last week");
  await site.replace(recording, tape(5, "Next month"));
  expect(await site.look(recording)).toMatchObject({ state: "writing", lines: [] });
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe("Next month");
});

it("ignores a late model response after staff replace the recording", async () => {
  const model = pretendModel();
  const site = await openSite(model.layer);
  const recording = await site.upload(tape(5, "Old recording"));
  await site.write(recording);
  model.beforeNextReply(() => site.replace(recording, tape(5, "New speech")));
  await site.settle();
  const after = await site.look(recording);
  expect(after.state).toBe("done");
  expect(wordsIn(after.lines)).toBe("New speech");
});

it("reveals completed lines only to staff who can read the entry", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.upload(tape(5, "Private lesson"));
  const colleague = { id: "jay", permissions: ["people.read"] } as const;
  await expect(site.write(recording, colleague)).rejects.toMatchObject({ code: "not_found" });
  await site.write(recording);
  await site.settle();
  expect(await site.look(recording)).toMatchObject({
    state: "done",
    lines: [{ at: 0, end: 5, text: "Private lesson" }],
  });
  await expect(site.look(recording, colleague)).rejects.toMatchObject({ code: "not_found" });
});

it("reports transcription as unavailable and refuses to start without Workers AI", async () => {
  const site = await openSite(noModel);
  const recording = await site.upload(tape(5));
  expect(await site.look(recording)).toMatchObject({
    state: "none",
    why: expect.stringMatching(/\S/u),
  });
  await expect(site.write(recording)).rejects.toMatchObject({ code: "condition" });
});

it("requires a school assignment to read or start a lesson transcript", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.pending(tape(10));
  await site.lesson(recording);
  const staff = { permissions: ["lessons.read"] } as const;
  await expect(site.look(recording, staff)).rejects.toMatchObject({ code: "not_found" });
  await expect(site.write(recording, staff)).rejects.toMatchObject({ code: "not_found" });
  await site.removeLesson();
  await expect(site.look(recording, staff)).rejects.toMatchObject({ code: "not_found" });
});

it("withholds a finished transcript when only an unassigned lesson uses the library recording", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.pending(tape(5, "Library lesson"));
  await site.write(recording);
  await site.settle();
  await site.addToLibrary(recording);
  await site.lesson(recording);
  await expect(site.look(recording, { permissions: ["lessons.read"] })).rejects.toMatchObject({
    code: "not_found",
  });
  await site.removeLesson();
  expect(wordsIn((await site.look(recording)).lines)).toBe("Library lesson");
});

it("requires a readable owner to transcribe an attached library recording", async () => {
  const site = await openSite(pretendModel().layer);
  const recording = await site.pending(tape(5, "Shared talk"));
  await site.addToLibrary(recording);
  await site.lesson(recording);
  await expect(site.write(recording)).rejects.toMatchObject({ code: "not_found" });
  await site.saveTalk(recording);
  expect(await site.write(recording)).toMatchObject({ state: "writing" });
  await site.settle();
  expect(wordsIn((await site.look(recording)).lines)).toBe("Shared talk");
});
