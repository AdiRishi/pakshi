import { decimalsOf } from "@repo/definition/values";
import { type WireMoney } from "@repo/definition/wire";

/** Money keeps all of its decimals, so that 12.50 is the same in every file. */
export type Cell = string | number | WireMoney;

/**
 * Excel runs a cell that starts like a formula, and visitors write what is in these. An apostrophe
 * in front makes it a text. Numbers are Pakshi's own and stay numbers.
 */
const harmless = (text: string) => (/^[=+\-@\t\r\n＝＋－＠]/u.test(text) ? `'${text}` : text);

const plainAmount = ({ $money: [minor, currency] }: WireMoney) => {
  const decimals = decimalsOf(currency);
  return (minor / 10 ** decimals).toFixed(decimals);
};

const write = (cell: Cell) => {
  if (cell instanceof Object) return plainAmount(cell);
  if (Number.isFinite(cell)) return String(cell);
  const text = harmless(String(cell));
  return /[",\r\n;]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Tells Excel that this is UTF-8. */
export const startOfCsv = "\uFEFF";
export const linesOf = (rows: readonly (readonly Cell[])[]) =>
  rows.map((row) => `${row.map(write).join(",")}\r\n`).join("");

export const toCsv = (rows: readonly (readonly Cell[])[]) => startOfCsv + linesOf(rows);
