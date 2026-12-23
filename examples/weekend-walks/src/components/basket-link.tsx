import { Link } from "@tanstack/react-router";

import type { Locale } from "../locale";
import type { Basket } from "../shop";
import { shopMessages } from "../shop-messages";
import { quietButtonClass } from "./account-fields";

export function BasketLink({ basket, locale }: { basket: Basket | null; locale: Locale }) {
  const count = basket?.lines.reduce((total, { quantity }) => total + quantity, 0) ?? 0;
  return (
    <Link to="/$locale/basket" params={{ locale }} className={quietButtonClass}>
      {shopMessages[locale].basketLink(count)}
    </Link>
  );
}
