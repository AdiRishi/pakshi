import { useTranslation } from "react-i18next";

import { PageTabs } from "../../layout/tabs.tsx";
import { useMayOpen } from "../../shell/menu.tsx";

export function OrderTabs() {
  const { t } = useTranslation();
  const mayOpen = useMayOpen();
  if (!mayOpen("/shop/sales")) return null;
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
