import { inEnglish } from "@repo/definition/texts";
import { expect, it } from "vitest";

import { asText, fromText, sayTo } from "../../src/index.ts";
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

it("decodes accented text in a Windows-1252 SRT file", () => {
  const srt = "1\r\n01:02:03,500 --> 01:02:05,000\r\n{\\an8}<i>L'\xe9t\xe9</i>\r\ncommence\r\n";
  const bytes = Uint8Array.from(srt, (letter) => letter.charCodeAt(0));
  expect(readSubtitles(decodeSubtitles(bytes.buffer))).toEqual([
    { at: 3723.5, end: 3725, text: "L'été commence" },
  ]);
});

it("omits words still on screen in rolling YouTube captions", () => {
  const captions = `WEBVTT
Kind: captions

00:00:00.160 --> 00:00:02.230 align:start position:0%
\u0020
good<00:00:00.480><c> evening</c>

00:00:02.230 --> 00:00:02.240 align:start position:0%
good evening
\u0020

00:00:02.240 --> 00:01:04.390 align:start position:0%
good evening
Tom<00:00:03.000><c> &amp;</c><00:00:03.100><c> Asha</c>`;
  expect(readSubtitles(captions)).toEqual([
    { at: 0.16, end: 2.23, text: "good evening" },
    { at: 2.24, end: 64.39, text: "Tom & Asha" },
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
  expect(fromText(field, written, { source: "canonical", timeZone })).toEqual({
    $date: "2027-10-31T01:30:55.123Z",
  });
});

it("shows every decimal place that a coordinate can have", () => {
  const field = { kind: "number", decimals: 6 } as const;
  const reading = { timeZone: "Indian/Mauritius", nameOf: () => undefined };
  expect(asText(field, -20.164722, { ...reading, locale: "en-GB" })).toBe("-20.164722");
  expect(asText(field, -20.164722, { ...reading, locale: "fr" })).toBe("-20,164722");
});

it("names a limit exactly, even with more places than the field accepts", () => {
  expect(inEnglish(sayTo({ is: "too small", least: 0.0001 }))).toContain("0.0001");
  expect(inEnglish(sayTo({ is: "too large", most: 1.23456 }))).toContain("1.23456");
});

it("reads a rupee amount from a form and leaves one in pounds for the check to refuse", () => {
  const field = { kind: "money", currency: "INR" } as const;
  const page = { source: "control", locale: "en-IN", timeZone: "Asia/Kolkata" } as const;
  expect(fromText(field, "₹1,23,456.78", page)).toEqual({ $money: [12_345_678, "INR"] });
  expect(fromText(field, "£1,250.50", page)).toBe("£1,250.50");
});
