import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";

export type Cell = string | number | boolean | null | undefined;

const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-\t\r\n＝＋＠－]/u;

/** An apostrophe keeps a spreadsheet from running text as a formula. */
function encodeCell(cell: Cell) {
  if (cell === null || cell === undefined) return "";
  if (!Predicate.isString(cell)) return String(cell);
  return `"${formula.test(cell) ? "'" : ""}${cell.replaceAll('"', '""')}"`;
}

const encodeRow = (row: readonly Cell[]) => row.map(encodeCell).join(",") + "\r\n";

/**
 * Answers a staff request with a CSV file, a page of rows at a time. The next page is read once the
 * browser has taken the last one, so a long list never has to fit in memory.
 */
export const csvFile = Effect.fnUntraced(function* <R>(
  name: string,
  headings: readonly string[],
  pages: Stream.Stream<readonly (readonly Cell[])[], Error, R>,
) {
  const body = yield* pages.pipe(
    Stream.map((rows) => rows.map(encodeRow).join("")),
    // Without this mark, Excel reads accents as other characters.
    (rows) => Stream.concat(Stream.succeed("\uFEFF" + encodeRow(headings)), rows),
    Stream.encodeText,
    // The browser only learns that the download broke off.
    Stream.tapCause((cause) =>
      Effect.sync(() => {
        if (!Cause.hasInterruptsOnly(cause))
          console.error(`The export of ${name} stopped. ${Cause.pretty(cause)}`);
      }),
    ),
    Stream.toReadableStreamEffect(),
  );
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
