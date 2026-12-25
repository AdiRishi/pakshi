import { useTranslation } from "react-i18next";

import { PageTabs } from "../layout/tabs.tsx";

/** The three lists about money. */
export function MoneyTabs() {
  const { t } = useTranslation();
  return (
    <PageTabs
      label={t("menu.payments")}
      tabs={[
        { to: "/payments", label: t("menu.payments") },
        { to: "/payments/memberships", label: t("memberships.title") },
        { to: "/payments/getting-paid", label: t("gettingPaid.title") },
      ]}
    />
  );
}
