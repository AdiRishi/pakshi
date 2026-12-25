export type Cell = string | number;

/**
 * Excel runs a cell that starts like a formula, and visitors write what is in these. An apostrophe
 * in front makes it a text. Numbers are Pakshi's own and stay numbers.
 */
const harmless = (text: string) => (/^[=+\-@\t\r\n＝＋－＠]/u.test(text) ? `'${text}` : text);

const write = (cell: Cell) => {
  if (Number.isFinite(cell)) return String(cell);
  const text = harmless(String(cell));
  return /[",\r\n;]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The first character tells Excel that this is UTF-8. */
export const toCsv = (rows: readonly (readonly Cell[])[]) =>
  `\uFEFF${rows.map((row) => row.map(write).join(",")).join("\r\n")}\r\n`;
