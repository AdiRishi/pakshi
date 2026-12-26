import { PageTabs } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../../i18n/words.ts";
import { useMayOpen, usePageNames } from "../../shell/menu.tsx";
import { words as ofSales } from "../sales/words.ts";

const onlyHere = { exact: true, includeSearch: false };

/** The orders and what was sold, for whoever may see both. */
export function OrderTabs() {
  const { title } = useWords(ofSales);
  const names = usePageNames();
  const mayOpen = useMayOpen();
  if (!mayOpen("/shop/sales")) return null;
  return (
    <PageTabs
      label={names.orders}
      links={[
        { label: names.orders, link: <Link to="/orders" activeOptions={onlyHere} /> },
        { label: title, link: <Link to="/shop/sales" activeOptions={onlyHere} /> },
      ]}
    />
  );
}
