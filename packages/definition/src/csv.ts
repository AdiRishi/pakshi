/** What stands between two cells. A French Excel writes `;`, and a copy out of a spreadsheet has tabs. */
const separators = [",", ";", "\t"];

export interface CsvRow {
  /** The number of its first line in the file. */
  readonly line: number;
  readonly cells: readonly string[];
}

/** Empty cells after the last column are harmless. */
export const hasExtraCells = (cells: readonly string[], width: number) =>
  cells.findLastIndex(Boolean) >= width;

/** The rows of a CSV file. Empty ones are left out. */
export function readCsv(file: string) {
  const text = file.replace(/^\uFEFF/u, "");
  const [heading = ""] = text.split("\n", 1);
  const count = (separator: string) => heading.split(separator).length;
  const [separator = ","] = separators.toSorted((one, other) => count(other) - count(one));

  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let isQuoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    const all = [...cells, cell].map((one) => one.trim());
    if (all.some(Boolean)) rows.push({ line: start, cells: all });
    [cells, cell, start] = [[], "", line];
  };
  for (let at = 0; at < text.length; at += 1) {
    const letter = text.charAt(at);
    if (letter === "\n") line += 1;
    if (isQuoted) {
      // In quotes, a quote is written twice.
      if (letter !== '"') cell += letter;
      else if (text[at + 1] === '"') {
        cell += letter;
        at += 1;
      } else isQuoted = false;
    } else if (letter === '"' && !cell.trim()) isQuoted = true;
    else if (letter === separator) {
      cells.push(cell);
      cell = "";
    } else if (letter === "\n") endRow();
    else cell += letter;
  }
  endRow();
  // Where a semicolon divides the cells, the comma belongs to the numbers.
  return { rows, hasDecimalComma: separator === ";" };
}
