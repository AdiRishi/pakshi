import { placeInWords } from "@repo/addresses/world";
import type { Reader } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { type Cell, toCsv } from "@repo/module/runtime";

import type { Document, DocumentLine } from "../contract/index.ts";
import { byRate } from "../rules/taxes.ts";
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
  const rows = documents.flatMap((document) => {
    const { kind, number, issuedOn, seller, buyer, place, currency, corrects, lines } = document;
    const sign = kind === "invoice" ? 1 : -1;
    const money = (amount: number) => wireMoney(sign * amount, currency);
    return [...Map.groupBy(lines, rateOf)].map(([rate, same]): readonly Cell[] => {
      const ofRate = byRate(same.flatMap((line) => line.taxes));
      return [
        number,
        say(`kind.${kind}`),
        issuedOn,
        seller.legalName,
        seller.taxNumber,
        buyer.name,
        buyer.taxNumber ?? "",
        placeInWords(place, reader),
        currency,
        `${rate / (million / 100)}%`,
        money(same.reduce((sum, { net }) => sum + net, 0)),
        ...taxes.map((name) => {
          const amount = ofRate
            .filter((tax) => tax.name === name)
            .reduce((sum, tax) => sum + tax.amount, 0);
          return money(amount);
        }),
        money(same.reduce((sum, { gross }) => sum + gross, 0)),
        corrects.map((one) => one.number).join(", "),
      ];
    });
  });
  const names = [
    say("table.number"),
    say("table.kind"),
    say("table.date"),
    say("table.issuer"),
    say("table.issuerNumber"),
    say("table.buyer"),
    say("table.taxNumber"),
    say("table.place"),
    say("table.currency"),
    say("table.rate"),
    say("table.net"),
    ...taxes,
    say("table.total"),
    say("table.corrects"),
  ];
  return toCsv([names, ...rows]);
}
