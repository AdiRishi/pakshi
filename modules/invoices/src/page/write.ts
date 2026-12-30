import { addressLines, placeInWords } from "@repo/addresses/world";
import { directionOf, readerOf } from "@repo/definition/texts";

import type { Document, WhyNoTax } from "../contract/index.ts";
import { rulesOf } from "../rules/countries.ts";
import { buyerNumbers, withName } from "../rules/numbers.ts";
import { taxTotal } from "../rules/taxes.ts";
import { titlesOf, writing } from "./words.ts";
import type { Written } from "./written.ts";

type Writing = ReturnType<typeof writing>;

const only = (value: string) => ({ value, more: [] });

const row = (
  line: Document["lines"][number],
  calculation: Document["calculation"],
  hasDiscount: boolean,
  { say, amount, percent, count }: Writing,
): Written["rows"][number] => {
  const { title, detail, code, unit, quantity, unitNet, discount, net, taxes, gross } = line;
  const pieces = [count(quantity), unit].filter(Boolean).join(" ");
  return {
    title,
    details: [
      detail,
      code === null ? "" : say("code", { code }),
      !calculation && line.calculation ? `${line.invoice} · ${line.calculation}` : "",
    ].filter(Boolean),
    cells: [
      ...(quantity > 0 ? [only(pieces), only(amount(unitNet))] : [null, null]),
      ...(hasDiscount ? [only(amount(discount))] : []),
      only(amount(net)),
      {
        value: amount(taxTotal(taxes)),
        more: taxes.map(({ name, rate }) => `${name} ${percent(rate)}`),
      },
      only(amount(gross)),
    ],
  };
};

/** Why some of it has no tax, in the words that the law of the seller asks for. */
const reasonsOf = ({ seller, lines }: Document, { say }: Writing) => {
  const words = {
    export: say(rulesOf(seller.place.country).onExport),
    reverse_charge: say("why.reverseCharge"),
    exempt: say("why.exempt"),
    voucher: say("why.voucher"),
    not_registered: "",
  } satisfies { readonly [Why in WhyNoTax]: string };
  const all = new Set(lines.flatMap(({ noTax }) => noTax ?? []));
  return [...all].map((why) => words[why]).filter(Boolean);
};

/**
 * Writes a document in the language of its buyer. The site's own texts don't count here, because the
 * law says what stands on it.
 */
export function writeDocument(document: Document): Written {
  const { language, seller, buyer, number, issuedOn, suppliedOn, corrects, replacedBy, place } =
    document;
  const reader = readerOf(language, {});
  const write = writing(document, reader);
  const { say, amount, money, percent, day } = write;
  const { taxNumberName } = seller;
  const hasDiscount = document.lines.some(({ discount }) => discount > 0);
  const buyerLines = [
    // A state alone says where the tax is due, and that stands above.
    ...(buyer.place?.line1 || buyer.place?.city ? addressLines(buyer.place, reader.locale) : []),
    ...buyerNumbers(buyer),
  ];
  return {
    language: reader.tag,
    direction: directionOf(reader.tag),
    paper: rulesOf(seller.place.country).paper,
    ...titlesOf(document, reader),
    number,
    seller: {
      name: seller.legalName,
      lines: [
        ...(seller.legalForm ? [seller.legalForm] : []),
        ...addressLines(seller.place, reader.locale),
        ...(seller.taxNumber ? [withName(taxNumberName, seller.taxNumber)] : []),
        ...seller.otherNumbers.map((one) => withName(one.name, one.number)),
      ],
    },
    facts: [
      [say("number"), number],
      [say("issued"), day(issuedOn)],
      ...(suppliedOn === issuedOn ? [] : [[say("supplied"), day(suppliedOn)] as const]),
      ...corrects.map(
        (one) =>
          [
            say("corrects"),
            say("correctsWhich", { number: one.number, day: day(one.issuedOn) }),
          ] as const,
      ),
      ...(replacedBy === undefined ? [] : [[say("replacedBy"), replacedBy] as const]),
      [say("place"), placeInWords(place, reader)],
      ...(document.calculation ? [[say("calculation"), document.calculation] as const] : []),
    ],
    buyer:
      buyer.name || buyerLines.length
        ? { label: say("to"), name: buyer.name, lines: buyerLines }
        : null,
    columns: [
      say("what"),
      say("quantity"),
      say("price"),
      ...(hasDiscount ? [say("discount")] : []),
      say("net"),
      say("tax"),
      say("gross"),
    ],
    rows: document.lines.map((line) => row(line, document.calculation, hasDiscount, write)),
    totals: [
      [say("allNet"), amount(document.net)],
      ...document.taxes.map(
        ({ name, rate, taxable, amount: tax }) =>
          [
            say("taxOn", { name, rate: percent(rate), taxable: amount(taxable) }),
            amount(tax),
          ] as const,
      ),
    ],
    gross: [say("allGross"), money(document.gross)],
    reasons: reasonsOf(document, write),
    footer: seller.footer,
    registered: { label: say("registered"), code: say("registeredCode") },
  };
}
