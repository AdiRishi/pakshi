import { placeInWords } from "@repo/addresses/world";
import { percentOf } from "@repo/definition/numbers";
import { moneyOf, sumOf } from "@repo/definition/numbers/server";
import type { Reader } from "@repo/definition/texts";
import { type Cell, toCsv } from "@repo/module/runtime";

import type { Document } from "../contract/index.ts";
import { taxBases, taxTotal } from "../rules/taxes.ts";
import { forStaff } from "../texts/staff/index.ts";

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
    const money = (amount: number) => moneyOf(amount, currency).times(sign).wire;
    return [...Map.groupBy(lines.flatMap(taxBases), (base) => base.rate)].map(([rate, same]) => {
      const charged = same.flatMap((line) => line.taxes);
      const net = sumOf(same.map((base) => base.net));
      const cells: Record<Extract<(typeof columns)[number], string>, Cell> = {
        number,
        kind: say(`kind.${kind}`),
        date: issuedOn,
        issuer: seller.legalName,
        issuerNumber: seller.taxNumber,
        buyer: buyer.name,
        taxNumber: buyer.kind === "business" ? (buyer.taxNumber?.number ?? "") : "",
        place: placeInWords(place, reader),
        currency,
        rate: `${percentOf(rate)}%`,
        net: money(net),
        total: money(sumOf([net, taxTotal(charged)])),
        corrects: corrects.map((one) => one.number).join(", "),
      };
      return columns.map((column) =>
        typeof column === "string"
          ? cells[column]
          : money(taxTotal(charged.filter((tax) => tax.name === column.tax))),
      );
    });
  });
  return toCsv([headings, ...rows]);
}
