import { useTranslation } from "react-i18next";

import { PageTabs } from "../../layout/tabs.tsx";
import { useMayOpen, usePageNames } from "../../shell/menu.tsx";

export function OrderTabs() {
  const { t } = useTranslation();
  const names = usePageNames();
  const mayOpen = useMayOpen();
  if (!mayOpen("/shop/sales")) return null;
  return (
    <PageTabs
      label={names.orders}
      tabs={[
        { to: "/shop/orders", label: names.orders },
        { to: "/shop/sales", label: t("sales.title") },
      ]}
    />
  );
}
