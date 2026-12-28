import { Section, useFormat } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import type { Invoice } from "./data.ts";
import { InvoiceLinks } from "./of-payment.tsx";
import { words } from "./words.ts";

/** The other documents of the sale, and what is left of this one after its credit notes. */
export function Credits({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { money } = useFormat();
  const { document, related, number } = invoice;
  const { currency, gross } = document;
  const credited = related.reduce(
    (sum, one) =>
      one.kind === "credit_note" && one.corrects.includes(number)
        ? sum + (one.gross.$money?.[0] ?? 0)
        : sum,
    0,
  );
  const isInvoice = document.kind === "invoice";
  if (!isInvoice && related.length === 0) return null;
  return (
    <Section
      title={text.credits}
      {...(isInvoice && {
        description:
          credited === 0
            ? text.noCredits
            : credited < gross
              ? text.credited(money(credited, currency), money(gross - credited, currency))
              : text.creditedAll,
      })}
    >
      {related.length > 0 && <InvoiceLinks invoices={related} label={text.credits} />}
    </Section>
  );
}
