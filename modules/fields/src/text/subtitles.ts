import type { Transcript } from "@repo/definition";

type Line = Transcript["lines"][number];

const time = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->/u;

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Many programs still write .srt files in the encoding of old Windows. */
export function decodeSubtitles(bytes: ArrayBuffer) {
  try {
    return utf8.decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const entities = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&nbsp;", " "],
]);
/** Leaves out formatting such as `<i>`, `<v Asha>` and `{\an8}`. */
const plain = (row: string) =>
  row
    .replaceAll(/<[^>]*>|\{\\[^}]*\}/gu, "")
    .replaceAll(/&(?:amp|lt|gt|nbsp);/gu, (entity) => entities.get(entity) ?? entity)
    .trim();

/** Captions that YouTube wrote show each line twice, and have times between the words. */
const isRolling = /<\d{2}:\d{2}:\d{2}\.\d{3}>/u;

/** Reads the lines of a subtitle file, .srt or .vtt. */
export function readSubtitles(text: string): readonly Line[] {
  const rolls = isRolling.test(text);
  let shown = "";
  return text
    .replaceAll(/\r\n?/gu, "\n")
    .split(/\n{2,}/u)
    .flatMap((part) => {
      const rows = part.trim().split("\n");
      const start = rows.findIndex((row) => time.test(row));
      if (start < 0) return [];
      const [, hours = "0", minutes, seconds, rest = "0"] = time.exec(rows[start] ?? "") ?? [];
      const said = rows
        .slice(start + 1)
        .map(plain)
        .filter((row) => row && !(rolls && row === shown));
      shown = said.at(-1) ?? shown;
      if (!said.length) return [];
      const at = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
      return [{ at: at + Number(rest.padEnd(3, "0")) / 1000, text: said.join(" ") }];
    });
}

/** Browsers only show .vtt, and the two formats differ in little else than the commas. */
export const toWebVtt = (text: string) =>
  text.startsWith("WEBVTT")
    ? text
    : `WEBVTT\n\n${text.replaceAll(/(\d{2}:\d{2}),(\d{3})/gu, "$1.$2")}`;
