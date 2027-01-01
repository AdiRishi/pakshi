import { Call, Site } from "@repo/module/runtime";
import { inLanguage } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";

import type { OrderRow } from "../orders/rows.ts";

/** For an order whose old links end, in each row another one. */
export const newLink = (sql: SqlClient) => sql.literal("lower(hex(randomblob(20)))");

export const builtInOrderUrl = (link: string, base: string | URL) =>
  new URL(`/pakshi/order/${link}`, base);

/** The site's order page, or Pakshi's if it has none. */
export const orderUrl = Effect.fnUntraced(function* ({
  link,
  language,
}: Pick<OrderRow, "link" | "language">) {
  const { address } = yield* Site;
  const { order: own } = (yield* Call).release.definition.pages;
  if (own === undefined) return builtInOrderUrl(link, address);
  const url = yield* inLanguage(new URL(own, address), language);
  url.searchParams.set("order", link);
  return url;
});
