import { placeInWords } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { type Cell, toCsv } from "@repo/module/runtime";

import type { Document, DocumentLine } from "../contract/index.ts";
import { byRate, taxTotal } from "../rules/taxes.ts";
import { forStaff } from "../texts/staff/index.ts";

const million = 1_000_000;

/** The whole rate of a line, so CGST and SGST of 9% each belong to 18%. */
const rateOf = ({ taxes }: DocumentLine) => taxes.reduce((sum, { rate }) => sum + rate, 0);

/**
 * Documents as a table for the bookkeeper, with a row for each rate of each document. What a credit
 * note takes back is below zero, so that a column can be added up.
 */
export function tableOf(documents: readonly Document[], reader: Reader) {
  const say = forStaff.in(reader);
  const taxes = [
    ...new Set(documents.flatMap((one) => one.taxes.map(({ name }) => name))),
  ].toSorted();
  const columns = [
    "number",
    "kind",
    "date",
    "issuer",
    "issuerNumber",
    "buyer",
    "taxNumber",
    "place",
    "currency",
    "rate",
    "net",
    ...taxes.map((tax) => ({ tax })),
    "total",
    "corrects",
  ] as const;
  const headings = columns.map((column) =>
    typeof column === "string" ? say(`table.${column}`) : column.tax,
  );
  const rows = documents.flatMap((document) => {
    const { kind, number, issuedOn, seller, buyer, place, currency, corrects, lines } = document;
    const sign = kind === "invoice" ? 1 : -1;
    const money = (amount: number) => wireMoney(sign * amount, currency);
    return [...Map.groupBy(lines, rateOf)].map(([rate, same]) => {
      const ofRate = byRate(same.flatMap((line) => line.taxes));
      const cells: Record<Extract<(typeof columns)[number], string>, Cell> = {
        number,
        kind: say(`kind.${kind}`),
        date: issuedOn,
        issuer: seller.legalName,
        issuerNumber: seller.taxNumber,
        buyer: buyer.name,
        taxNumber: buyer.taxNumber ?? "",
        place: placeInWords(place, reader),
        currency,
        rate: `${rate / (million / 100)}%`,
        net: money(same.reduce((sum, { net }) => sum + net, 0)),
        total: money(same.reduce((sum, { gross }) => sum + gross, 0)),
        corrects: corrects.map((one) => one.number).join(", "),
      };
      return columns.map((column) =>
        typeof column === "string"
          ? cells[column]
          : money(taxTotal(ofRate.filter((tax) => tax.name === column.tax))),
      );
    });
  });
  return toCsv([headings, ...rows]);
}
