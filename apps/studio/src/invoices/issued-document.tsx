import { percentOf } from "@repo/definition/numbers";
import { math } from "@repo/definition/numbers/site";
import { buyerNumbers } from "@repo/invoices/rules";
import { Facts, useFormat } from "@repo/ui";
import type { ReactNode } from "react";

import { useFullDay } from "../format/dates.ts";
import { placeLines } from "../format/place.ts";
import { useWords } from "../i18n/words.ts";
import { useCountryName } from "../shop/countries.ts";
import type { Invoice } from "./data.ts";
import { words } from "./words.ts";

type Line = Invoice["document"]["lines"][number];

/** What a document says. It never changes, and staff can read it before its buyer can. */
export function IssuedDocument({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { money, number: count } = useFormat();
  const day = useFullDay();
  const countryName = useCountryName();
  const { document, number, place } = invoice;
  const { kind, seller, buyer, issuedOn, suppliedOn, currency, reason } = document;
  const amount = (value: number) => money(value, currency);
  const percent = (rate: number) => `${count(percentOf(rate))}%`;
  const taxOf = ({ taxes, noTax }: Line) =>
    noTax === null ? percent(math.sumOf(taxes.map(({ rate }) => rate))) : text.noTax[noTax];
  return (
    <section aria-label={text.asIssued} className="ui-panel grid grid-cols-[minmax(0,1fr)] gap-6">
      <header className="flex flex-wrap justify-between gap-x-8 gap-y-4">
        <div>
          <h2 className="text-lg">{kind === "invoice" ? text.invoice : text.creditNote}</h2>
          <p className="text-muted-foreground wrap-anywhere">{number}</p>
        </div>
        <Party name={seller.legalName} lines={placeLines(seller.place, countryName)}>
          {seller.legalForm}
          {seller.taxNumber && `${seller.taxNumberName} ${seller.taxNumber}`}
          {seller.otherNumbers.map((one) => `${one.name} ${one.number}`)}
        </Party>
      </header>
      <div className="grid items-start gap-x-8 gap-y-4 sm:grid-cols-2">
        <div>
          <p className="text-muted-foreground">{text.billedTo}</p>
          <Party
            name={buyer.name || text.nobodyNamed}
            lines={buyer.place ? placeLines(buyer.place, countryName) : []}
          >
            {buyerNumbers(buyer)}
          </Party>
        </div>
        <Facts
          items={[
            [text.issued, day(issuedOn)],
            [text.supplied, day(suppliedOn)],
            [text.place, place],
            [text.calculation, document.calculation],
            [text.why, reason],
          ]}
        />
      </div>
      <table className="w-full [&_td]:py-2.5 [&_td]:align-top [&_th]:pb-2 [&_th]:font-normal">
        <thead className="text-muted-foreground border-border border-b text-start">
          <tr>
            <th className="text-start">{text.item}</th>
            <th className="ps-4 text-end max-sm:hidden">{text.quantity}</th>
            <th className="ps-4 text-end max-sm:hidden">{text.price}</th>
            <th className="ps-4 text-end">{text.tax}</th>
            <th className="ps-4 text-end">{text.net}</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y tabular-nums">
          {document.lines.map((line) => {
            const { source, title, detail, quantity, unit, unitNet, discount, net } = line;
            const pieces = quantity > 0 ? [count(quantity), unit].filter(Boolean).join(" ") : "";
            return (
              <tr key={`${line.invoice ?? ""} ${source}`} data-line>
                <td className="wrap-anywhere">
                  {title}
                  <span className="text-muted-foreground block empty:hidden">{detail}</span>
                  {!document.calculation && line.calculation && (
                    <span className="text-muted-foreground block">
                      {line.invoice} · {line.calculation}
                    </span>
                  )}
                  {pieces && (
                    <span className="text-muted-foreground block sm:hidden">
                      {pieces} × {amount(unitNet)}
                    </span>
                  )}
                  {discount > 0 && (
                    <span className="text-muted-foreground block">
                      {text.discount(amount(-discount))}
                    </span>
                  )}
                </td>
                <td className="ps-4 text-end max-sm:hidden">{pieces}</td>
                <td className="ps-4 text-end max-sm:hidden">{amount(unitNet)}</td>
                <td className="ps-4 text-end">{taxOf(line)}</td>
                <td className="ps-4 text-end">{amount(net)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="grid w-full grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 tabular-nums sm:ms-auto sm:w-80">
        <dt className="text-muted-foreground">{text.net}</dt>
        <dd className="text-end">{amount(document.net)}</dd>
        {document.taxes.map(({ name, rate, taxable, amount: tax }) => (
          <div key={`${name} ${rate}`} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-muted-foreground">
              {text.taxOn(`${name} ${percent(rate)}`, amount(taxable))}
            </dt>
            <dd className="text-end">{amount(tax)}</dd>
          </div>
        ))}
        <dt className="font-semibold">{text.gross}</dt>
        <dd className="text-end font-semibold">{amount(document.gross)}</dd>
      </dl>
      {seller.footer && (
        <p className="text-muted-foreground text-pretty whitespace-pre-line">{seller.footer}</p>
      )}
    </section>
  );
}

interface PartyProps {
  name: string;
  lines: readonly string[];
  /** Its numbers, each on a line of its own. */
  children: ReactNode;
}

const Party = ({ name, lines, children }: PartyProps) => (
  <address className="wrap-anywhere not-italic">
    <span className="block font-semibold">{name}</span>
    {[...lines, ...[children].flat(2)].filter(Boolean).map((line, index) => (
      <span key={index} className="block">
        {line}
      </span>
    ))}
  </address>
);
