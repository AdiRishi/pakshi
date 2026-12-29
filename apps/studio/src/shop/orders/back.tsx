import { Link } from "@tanstack/react-router";

import { backToList } from "../../lists/way.ts";
import { usePageNames } from "../../shell/menu.tsx";

/** Leads back to the list as somebody left it. */
export function useOrdersBack() {
  const { orders } = usePageNames();
  return {
    label: orders,
    link: <Link to="/orders" {...backToList("orders.list")} />,
  };
}
