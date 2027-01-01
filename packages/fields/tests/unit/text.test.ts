import { expect, it } from "vitest";

import { asText, fromText } from "../../src/index.ts";
import { toSlug } from "../../src/text/slugs.ts";
import { decodeSubtitles, readSubtitles } from "../../src/text/subtitles.ts";

it("folds French accents but keeps Hindi vowels and digits in the same slug", () => {
  expect(toSlug("L'été à l’école : संगीत २०२६")).toBe("lete-a-lecole-संगीत-२०२६");
});

it("leaves the slug empty for a title made of symbols", () => {
  expect(toSlug("  -- 🌧 -- ")).toBe("");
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

it("keeps the exact second occurrence of a repeated hour in spreadsheet exports", () => {
  const time = Date.parse("2027-10-31T01:30:55.123Z");
  const field = { kind: "datetime" } as const;
  const timeZone = "Europe/London";
  const written = asText(field, time, { timeZone, nameOf: () => undefined });
  expect(fromText(field, written, timeZone)).toEqual({ $date: "2027-10-31T01:30:55.123Z" });
});
