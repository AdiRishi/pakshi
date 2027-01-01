import { math } from "@repo/definition/numbers/site";
import { Section, useFormat } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import type { Invoice } from "./data.ts";
import { useLeft } from "./left.ts";
import { InvoiceLinks } from "./of-payment.tsx";
import { words } from "./words.ts";

/** The other documents of the sale, and what is left of this one after its credit notes. */
export function Credits({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { money } = useFormat();
  const { document, related } = invoice;
  const { currency, gross } = document;
  const left = useLeft(invoice);
  const isInvoice = document.kind === "invoice";
  if (!isInvoice && related.length === 0) return null;
  return (
    <Section
      title={text.credits}
      {...(isInvoice &&
        left !== undefined && {
          description:
            left === gross
              ? text.noCredits
              : left > 0
                ? text.credited(
                    money(math.exact(gross).minus(left).units, currency),
                    money(left, currency),
                  )
                : text.creditedAll,
        })}
    >
      {related.length > 0 && <InvoiceLinks invoices={related} label={text.credits} />}
    </Section>
  );
}
