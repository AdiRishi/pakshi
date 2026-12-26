import { PageTabs as PageTabsOfUi } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useWords } from "../i18n/words.ts";
import { words } from "../invoices/words.ts";
import { PageTabs } from "../layout/tabs.tsx";
import { useSite } from "../shell/site.ts";

/** The lists about money. */
function useMoneyTabs() {
  const { t } = useTranslation();
  const { title } = useWords(words);
  const { invoices } = useSite();
  return [
    { to: "/payments", label: t("menu.payments") },
    { to: "/payments/memberships", label: t("memberships.title") },
    ...(invoices ? [{ to: "/payments/invoices", label: title } as const] : []),
  ] as const;
}

export function MoneyTabs() {
  const { t } = useTranslation();
  return <PageTabs label={t("menu.payments")} tabs={useMoneyTabs()} />;
}

/** The same for a page that is built with `@repo/ui`. */
export function NewMoneyTabs() {
  const { t } = useTranslation();
  return (
    <PageTabsOfUi
      label={t("menu.payments")}
      links={useMoneyTabs().map(({ to, label }) => ({
        label,
        link: <Link to={to} activeOptions={{ exact: true, includeSearch: false }} />,
      }))}
    />
  );
}
