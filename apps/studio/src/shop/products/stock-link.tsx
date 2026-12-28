import { TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Availability } from "./availability.ts";

/** Leads to the count of the item that decides whether a variant can be bought. */
export const StockLink = ({
  stock: { name, item },
  children,
}: {
  stock: Pick<Availability["stock"], "item" | "name">;
  children: ReactNode;
}) => (
  <TextLink link={<Link to="/inventory" search={{ list: "all", q: name ?? item }} />}>
    {children}
  </TextLink>
);
