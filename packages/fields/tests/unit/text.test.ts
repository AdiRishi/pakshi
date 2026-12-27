import { expect, it } from "vitest";

import { momentOf } from "../../src/text/clock-time.ts";
import { toSlug } from "../../src/text/slugs.ts";
import { decodeSubtitles, readSubtitles } from "../../src/text/subtitles.ts";

it("folds French accents but keeps Hindi vowels and digits in the same slug", () => {
  expect(toSlug("L'été à l’école : संगीत २०२६")).toBe("lete-a-lecole-संगीत-२०२६");
});

it("leaves the slug empty for a title made of symbols", () => {
  expect(toSlug("  -- 🌧 -- ")).toBe("");
});

it("keeps 9 am in London at the right UTC time across the spring clock change", () => {
  expect(momentOf("2027-03-27T09:00", "Europe/London")).toBe(Date.parse("2027-03-27T09:00Z"));
  expect(momentOf("2027-03-28T09:00", "Europe/London")).toBe(Date.parse("2027-03-28T08:00Z"));
});

it("rejects a time that London clocks skip in spring", () => {
  expect(momentOf("2026-03-29T01:30", "Europe/London")).toBeUndefined();
});

it("chooses the first occurrence of a time London clocks repeat in autumn", () => {
  expect(momentOf("2026-10-25T01:30", "Europe/London")).toBe(Date.parse("2026-10-25T00:30Z"));
});

it("keeps the seconds when a Kolkata time falls on the previous UTC day", () => {
  expect(momentOf("2026-01-01T00:15:30", "Asia/Kolkata")).toBe(Date.parse("2025-12-31T18:45:30Z"));
});

it("reads Hindi and English together in a UTF-8 SRT caption", () => {
  const srt = "1\r\n00:00:01,250 --> 00:00:02,500\r\n<i>Tom</i>\r\n&amp; आशा";
  const bytes = new TextEncoder().encode(srt);
  expect(readSubtitles(decodeSubtitles(bytes.buffer))).toEqual([
    { at: 1.25, end: 2.5, text: "Tom & आशा" },
  ]);
});

it("keeps both WebVTT cues when a speaker repeats the same words", () => {
  const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\nEncore\n\n00:02.000 --> 00:03.000\nEncore";
  expect(readSubtitles(vtt)).toEqual([
    { at: 1, end: 2, text: "Encore" },
    { at: 2, end: 3, text: "Encore" },
  ]);
});
