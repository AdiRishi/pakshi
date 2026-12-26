import { PageTabs } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { useMayOpen, usePageNames } from "../../shell/menu.tsx";

const onlyHere = { exact: true, includeSearch: false };

/** The orders and what was sold, for whoever may see both. */
export function OrderTabs() {
  const { t } = useTranslation();
  const names = usePageNames();
  const mayOpen = useMayOpen();
  if (!mayOpen("/shop/sales")) return null;
  return (
    <PageTabs
      label={names.orders}
      links={[
        { label: names.orders, link: <Link to="/orders" activeOptions={onlyHere} /> },
        { label: t("sales.title"), link: <Link to="/shop/sales" activeOptions={onlyHere} /> },
      ]}
    />
  );
}
