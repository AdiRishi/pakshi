import type { Transcript } from "@repo/definition";

type Line = Transcript["lines"][number];

const time = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->/u;

/** Reads the lines of a subtitle file, .srt or .vtt. */
export function readSubtitles(text: string): readonly Line[] {
  return text
    .replaceAll("\r\n", "\n")
    .split(/\n{2,}/u)
    .flatMap((part) => {
      const rows = part.trim().split("\n");
      const start = rows.findIndex((row) => time.test(row));
      const [, hours = "0", minutes, seconds, rest = "0"] = time.exec(rows[start] ?? "") ?? [];
      const words = rows
        .slice(start + 1)
        .join(" ")
        .replaceAll(/<[^>]*>/gu, "")
        .trim();
      if (start < 0 || !words) return [];
      const at = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
      return [{ at: at + Number(rest.padEnd(3, "0")) / 1000, text: words }];
    });
}

/** Browsers only show .vtt, and the two formats differ in little else than the commas. */
export const toWebVtt = (text: string) =>
  text.startsWith("WEBVTT")
    ? text
    : `WEBVTT\n\n${text.replaceAll(/(\d{2}:\d{2}),(\d{3})/gu, "$1.$2")}`;
