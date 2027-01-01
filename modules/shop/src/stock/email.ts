import { dayOf } from "@repo/definition/time";
import { nameOfThing } from "@repo/definition/values";
import type { EmailRow } from "@repo/definition/wire";
import { cut, Email } from "@repo/email";
import { job } from "@repo/module/contract";
import {
  Call,
  Database,
  defineEmail,
  isOneOf,
  rowsOf,
  Studio,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { OptionsText } from "../catalogue/options.ts";
import { forStaff } from "../texts/staff/index.ts";
import { available } from "./free.ts";
import { stockSettings } from "./warnings.ts";

interface News {
  readonly site: string;
  readonly url: string;
  readonly items: readonly EmailRow[];
  readonly hasMore: boolean;
}

export const lowStockEmail = defineEmail({
  id: "shop.low_stock",
  to: "staff",
  title: forStaff.said("stock.email"),
  when: forStaff.said("stock.when"),
  says: forStaff,
  texts: {
    subject: "stock.subject",
    heading: "stock.heading",
    opening: "stock.opening",
    button: "stock.open",
  },
  labels: { site: forStaff.said("stock.site") },
  write: ({ site, url, items, hasMore }: News, reader) => ({
    values: { site },
    url,
    parts: [{ facts: items }, ...(hasMore ? [{ small: forStaff.in(reader)("stock.more") }] : [])],
  }),
  example: Effect.gen(function* () {
    const example: News = {
      site: (yield* Call).release.definition.name,
      url: (yield* Studio).linkTo("/inventory"),
      items: [
        ["Moor jumper, S", "2"],
        ["Moor jumper, M", "0"],
      ],
      hasMore: false,
    };
    return example;
  }),
});

export const lowStockJob = job("shop.low_stock", {});

const readLow = rowsOf(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    options: OptionsText,
    stock: Schema.Int,
  }),
);

/** The email and the record of which warnings it carries must survive a restart together. */
export const tellLowStock = transaction(
  Effect.gen(function* () {
    const { definition } = (yield* Call).release;
    if (!definition.shop || !definition.email) return;
    const today = dayOf(yield* Clock.currentTimeMillis, definition.timeZone);
    if ((yield* stockSettings).told_day === today) return;
    const { sql } = yield* Database;
    const rows =
      yield* readLow(sql`SELECT id, title, options, max(0, ${yield* available}) AS stock FROM shop_variants v
    WHERE low_since IS NOT NULL AND low_told = 0 AND title IS NOT NULL
    ORDER BY low_since, id`);
    if (!rows.length) return;

    // Email accepts 100 KB including its heading and link. Leave overflow for tomorrow.
    const encoder = new TextEncoder();
    let room = 90_000;
    const items: EmailRow[] = [];
    for (const row of rows) {
      const item: EmailRow = [cut(nameOfThing(row), 500), String(row.stock)];
      room -= encoder.encode(JSON.stringify(item)).length + 1;
      if (room < 0) break;
      items.push(item);
    }
    const news = {
      site: definition.name,
      url: (yield* Studio).linkTo("/inventory"),
      items,
      hasMore: items.length < rows.length,
    };
    yield* (yield* Email).tellStaff(lowStockEmail, () => news, {
      to: "staff",
      needs: "stock.edit",
      secret: false,
      once: `shop:low-stock:${today}`,
    });
    const ids = rows.slice(0, items.length).map(({ id }) => id);
    yield* sql`UPDATE shop_variants SET low_told = 1 WHERE ${isOneOf(sql, "id", ids)}`;
    yield* sql`UPDATE shop_stock_settings SET told_day = ${today}`;
  }),
);
