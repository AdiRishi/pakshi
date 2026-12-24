import type { Database, DatabaseError } from "@pakshi/runtime";
import {
  AdjustGiftCard,
  AdjustStock,
  GiftQuery,
  IssueGiftCard,
  SaveDiscount,
  SavePrice,
  SaveProduct,
  SaveShipping,
  SaveTax,
  SaveVariant,
  StockQuery,
  type Overview,
} from "@repo/commerce-contract";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Schema } from "effect";

import * as Balances from "./balances.js";
import * as Catalogue from "./catalogue.js";
import { command, digest, write } from "./writes.js";

type Fields = Readonly<Record<string, string | number | null>>;

export function staffOperations(database: Database["Service"]) {
  const { db } = database;
  function save(
    table: string,
    input: Pick<SaveProduct, "revision" | "idempotencyKey">,
    key: Fields,
    fields: Fields,
    requires = sql`1`,
  ) {
    const list = (parts: SQL[]) => sql.join(parts, sql`,`);
    const names = (row: Fields) => Object.keys(row).map((name) => sql`${sql.identifier(name)}`);
    const values = Object.values({ ...key, ...fields }).map((value) => sql`${value}`);
    const target = sql.identifier(table);
    const row = sql.join(
      Object.entries(key).map(([name, value]) => sql`${sql.identifier(name)}=${value}`),
      sql` AND `,
    );
    const updates = names(fields).map((name) => sql`${name}=excluded.${name}`);
    return write(database, {
      operation: table,
      input,
      condition: sql`(SELECT revision FROM ${target} WHERE ${row}) IS ${input.revision} AND ${requires}`,
      statements: (revision, saved) => [
        db.run(sql`INSERT INTO ${target} (${list(names({ ...key, ...fields }))},revision)
          SELECT ${list(values)},${revision} WHERE ${saved}
          ON CONFLICT (${list(names(key))}) DO UPDATE SET ${list(updates)},revision=excluded.revision`),
      ],
    });
  }

  const saveProduct = command(SaveProduct, (data) =>
    save(
      "commerce_products",
      data,
      { id: data.id },
      {
        title: data.title,
        description: data.description,
        active: Number(data.active),
      },
    ),
  );

  const saveVariant = command(SaveVariant, (data) =>
    save(
      "commerce_variants",
      data,
      { id: data.id },
      {
        product_id: data.productId,
        title: data.title,
        active: Number(data.active),
        fulfilment: JSON.stringify(data.fulfilment),
        tax_class: data.taxClass,
      },
      sql`EXISTS (SELECT 1 FROM commerce_products WHERE id=${data.productId})`,
    ),
  );

  const savePrice = command(SavePrice, (data) =>
    save(
      "commerce_prices",
      data,
      {
        market: data.market,
        currency: data.currency,
        variant_id: data.variantId,
      },
      { amount: data.amount, active: Number(data.active) },
      sql`EXISTS (SELECT 1 FROM commerce_variants WHERE id=${data.variantId})`,
    ),
  );

  const saveTax = command(SaveTax, (data) =>
    save(
      "commerce_tax",
      data,
      { market: data.market, currency: data.currency },
      {
        country: data.country,
        mode: data.mode,
        rates: JSON.stringify(data.rates),
        tax_shipping: Number(data.taxShipping),
      },
    ),
  );

  const saveShipping = command(SaveShipping, (data) =>
    save(
      "commerce_shipping",
      data,
      { market: data.market, currency: data.currency, id: data.id },
      {
        kind: data.kind,
        label: data.label,
        amount: data.amount,
        free_above: data.freeAbove ?? null,
        active: Number(data.active),
      },
    ),
  );

  const saveDiscount = command(SaveDiscount, (data) => {
    if (data.startsAt !== undefined && data.endsAt !== undefined && data.startsAt >= data.endsAt)
      return Effect.succeed({ status: "invalid" });
    return save(
      "commerce_discounts",
      data,
      { market: data.market, currency: data.currency, code: data.code },
      {
        label: data.label,
        active: Number(data.active),
        minimum_subtotal: data.minimumSubtotal,
        benefit: JSON.stringify(data.benefit),
        starts_at: data.startsAt ?? null,
        ends_at: data.endsAt ?? null,
      },
    );
  });

  const adjustStock = command(AdjustStock, (data, now) => {
    const { variantId, delta, reason } = data;
    return write(database, {
      operation: "adjustStock",
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_variants v LEFT JOIN commerce_stock s ON s.variant_id=v.id
        WHERE v.id=${variantId} AND json_extract(v.fulfilment,'$.kind')='physical' AND s.revision IS ${data.revision}
        AND COALESCE(s.on_hand,0)+${delta} BETWEEN COALESCE(s.held,0) AND 9007199254740991)`,
      statements: (revision, saved) => [
        db.run(sql`INSERT INTO commerce_stock(variant_id,revision)
          SELECT ${variantId},${revision} WHERE ${saved} ON CONFLICT(variant_id) DO NOTHING`),
        db.run(sql`INSERT INTO commerce_stock_changes(variant_id,revision,kind,reason,delta,held_delta,created_at)
          SELECT ${variantId},${revision},'adjustment',${reason},${delta},0,${now} WHERE ${saved}`),
      ],
    });
  });

  const issueGiftCard = command(
    IssueGiftCard,
    Effect.fnUntraced(function* (data, now) {
      const { id, currency, amount } = data;
      const expiresAt = data.expiresAt ?? null;
      const hash = yield* digest(data.code);
      return yield* write(database, {
        operation: "issueGiftCard",
        input: data,
        condition: sql`NOT EXISTS (SELECT 1 FROM commerce_gift_cards WHERE id=${id} OR code_hash=${hash})
          AND (${expiresAt} IS NULL OR ${expiresAt}>${now})`,
        statements: (revision, saved) => [
          db.run(sql`INSERT INTO commerce_gift_cards(id,code_hash,currency,expires_at,revision)
            SELECT ${id},${hash},${currency},${expiresAt},${revision} WHERE ${saved}`),
          db.run(sql`INSERT INTO commerce_gift_changes(gift_card_id,revision,kind,delta,held_delta,created_at)
            SELECT ${id},${revision},'issue',${amount},0,${now} WHERE ${saved}`),
        ],
      });
    }),
  );

  const adjustGiftCard = command(AdjustGiftCard, (data, now) => {
    const { giftCardId, delta, reason } = data;
    return write(database, {
      operation: "adjustGiftCard",
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_gift_cards WHERE id=${giftCardId} AND revision=${data.revision}
        AND balance+${delta} BETWEEN held AND 9007199254740991)`,
      statements: (revision, saved) => [
        db.run(sql`UPDATE commerce_gift_cards SET active=${Number(data.active)}
          WHERE id=${giftCardId} AND ${saved}`),
        db.run(sql`INSERT INTO commerce_gift_changes(gift_card_id,revision,kind,reason,delta,held_delta,created_at)
          SELECT ${giftCardId},${revision},'adjustment',${reason},${delta},0,${now} WHERE ${saved}`),
      ],
    });
  });

  const overview = Effect.fnUntraced(function* (): Effect.fn.Return<Overview, DatabaseError> {
    return { ...(yield* Catalogue.overview(database)), ...(yield* Balances.balances(database)) };
  });

  const stockChanges = (query: StockQuery) =>
    Schema.is(StockQuery)(query)
      ? Balances.stockHistory(database, query.variantId)
      : Effect.succeed([]);
  const giftChanges = (query: GiftQuery) =>
    Schema.is(GiftQuery)(query)
      ? Balances.giftHistory(database, query.giftCardId)
      : Effect.succeed([]);

  return {
    overview,
    saveProduct,
    saveVariant,
    savePrice,
    saveTax,
    saveShipping,
    saveDiscount,
    issueGiftCard,
    adjustGiftCard,
    adjustStock,
    stockChanges,
    giftChanges,
  };
}
