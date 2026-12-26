import { expect, it } from "vitest";

import { momentOf } from "../src/text/clock-time.ts";
import { toSlug } from "../src/text/slugs.ts";
import { readSubtitles } from "../src/text/subtitles.ts";

it.each([
  ["L'été à l’école", "lete-a-lecole"],
  ["किताबें और संगीत", "किताबें-और-संगीत"],
  ["  -- 🌧 -- ", ""],
])("makes an address out of %j", (title, slug) => {
  expect(toSlug(title)).toBe(slug);
});

it.each([
  ["2026-03-29T01:30", "Europe/London", undefined],
  ["2026-10-25T01:30", "Europe/London", Date.parse("2026-10-25T00:30Z")],
  ["2026-01-01T00:15:30", "Asia/Kolkata", Date.parse("2025-12-31T18:45:30Z")],
])("reads %s on a clock in %s", (written, zone, moment) => {
  expect(momentOf(written, zone)).toBe(moment);
});

it.each([
  {
    format: "SRT",
    file: "1\r\n00:00:01,250 --> 00:00:02,500\r\n<i>Tom</i>\r\n&amp; Asha",
    lines: [{ at: 1.25, end: 2.5, text: "Tom & Asha" }],
  },
  {
    format: "WebVTT",
    file: "WEBVTT\n\n00:01.0 --> 00:02.0\nEncore\n\n00:02.0 --> 00:03.0\nEncore",
    lines: [
      { at: 1, end: 2, text: "Encore" },
      { at: 2, end: 3, text: "Encore" },
    ],
  },
])("keeps the words and times of each $format subtitle", ({ file, lines }) => {
  expect(readSubtitles(file)).toEqual(lines);
});
