import { Call, Site } from "@repo/module/runtime";
import { inLanguage } from "@repo/pages";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";

import type { OrderRow } from "../orders/rows.ts";

/** For an order whose old links end, in each row another one. */
export const newLink = (sql: SqlClient) => sql.literal("lower(hex(randomblob(20)))");

/** The page of an order: Pakshi's, or that of the site. Every email about it leads there. */
export const orderUrl = Effect.fnUntraced(function* ({
  link,
  language,
}: Pick<OrderRow, "link" | "language">) {
  const { address } = yield* Site;
  const { order: own } = (yield* Call).release.definition.pages;
  if (own === undefined) return new URL(`/pakshi/order/${link}`, address);
  const url = yield* inLanguage(new URL(own, address), language);
  url.searchParams.set("order", link);
  return url;
});
