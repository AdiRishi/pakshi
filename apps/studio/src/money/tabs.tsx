import { PageTabs } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { words as ofInvoices } from "../invoices/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { words } from "./words.ts";

const onlyHere = { exact: true, includeSearch: false };

/** The lists about money. */
export function MoneyTabs() {
  const text = useWords(words);
  const names = usePageNames();
  const { title: invoicesTitle } = useWords(ofInvoices);
  const { invoices } = useSite();
  return (
    <PageTabs
      label={names.payments}
      links={[
        { label: names.payments, link: <Link to="/payments" activeOptions={onlyHere} /> },
        {
          label: text.memberships,
          link: <Link to="/payments/memberships" activeOptions={onlyHere} />,
        },
        {
          label: text.payouts.title,
          link: <Link to="/payments/payouts" activeOptions={onlyHere} />,
        },
        ...(invoices
          ? [
              {
                label: invoicesTitle,
                link: <Link to="/payments/invoices" activeOptions={onlyHere} />,
              },
            ]
          : []),
      ]}
    />
  );
}
