import { useTranslation } from "react-i18next";

import { PageTabs } from "../../layout/tabs.tsx";

export function OrderTabs() {
  const { t } = useTranslation();
  return (
    <PageTabs
      label={t("menu.orders")}
      tabs={[
        { to: "/shop/orders", label: t("menu.orders") },
        { to: "/shop/sales", label: t("sales.title") },
      ]}
    />
  );
}
