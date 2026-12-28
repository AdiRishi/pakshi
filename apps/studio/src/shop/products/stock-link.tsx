import { TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** Leads to the stock item that decides whether a variant can be bought, and from there back here. */
export const StockLink = ({ item, children }: { item: string; children: ReactNode }) => (
  <TextLink link={<Link to="/inventory/$item" params={{ item }} search={{ from: "products" }} />}>
    {children}
  </TextLink>
);
