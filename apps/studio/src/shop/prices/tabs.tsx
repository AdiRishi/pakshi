import { useTranslation } from "react-i18next";

import { PageTabs } from "../../layout/tabs.tsx";

export function PriceTabs() {
  const { t } = useTranslation();
  return (
    <PageTabs
      label={t("menu.deliveries")}
      tabs={[
        { to: "/shop/deliveries", label: t("deliveries.title") },
        { to: "/shop/codes", label: t("codes.title") },
      ]}
    />
  );
}
