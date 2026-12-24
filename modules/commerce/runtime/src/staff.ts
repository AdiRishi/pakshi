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
import * as Inventory from "@repo/inventory";
import * as Catalogue from "@repo/product-catalogue";
import { Effect, Schema } from "effect";

import { command, digest, guard, write, type Database } from "./writes.js";

type Fields = Readonly<Record<string, string | number | null>>;

export function staffOperations(db: Database) {
  function save(
    table: string,
    input: Pick<SaveProduct, "revision" | "idempotencyKey">,
    key: Fields,
    fields: Fields,
    check?: { sql: string; param: string },
  ) {
    const keys = Object.keys(key);
    const values = Object.keys(fields);
    const columns = [...keys, ...values];
    const where = keys.map((name) => name + "=?").join(" AND ");
    const updates = values.map((name) => name + "=excluded." + name).join(",");
    const condition = `(SELECT revision FROM ${table} WHERE ${where}) IS ?`;
    const params = [...Object.values(key), input.revision];
    return write(db, {
      operation: table,
      input,
      condition: check ? condition + " AND " + check.sql : condition,
      params: check ? [...params, check.param] : params,
      statements: (revision) => [
        db
          .prepare(`INSERT INTO ${table} (${columns.join(",")},revision)
          SELECT ${columns.map(() => "?").join(",")},? WHERE ${guard}
          ON CONFLICT (${keys.join(",")}) DO UPDATE SET ${updates},revision=excluded.revision`)
          .bind(...Object.values(key), ...Object.values(fields), revision, revision),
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
        fulfilment: Catalogue.encodeFulfilment(data.fulfilment),
        tax_class: data.taxClass,
      },
      { sql: "EXISTS (SELECT 1 FROM commerce_products WHERE id=?)", param: data.productId },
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
      { sql: "EXISTS (SELECT 1 FROM commerce_variants WHERE id=?)", param: data.variantId },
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
        rates: Catalogue.encodeRates(data.rates),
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

  const saveDiscount = command(SaveDiscount, async (data) => {
    if (data.startsAt !== undefined && data.endsAt !== undefined && data.startsAt >= data.endsAt)
      return { status: "invalid" };
    return save(
      "commerce_discounts",
      data,
      { market: data.market, currency: data.currency, code: data.code },
      {
        label: data.label,
        active: Number(data.active),
        minimum_subtotal: data.minimumSubtotal,
        benefit: Catalogue.encodeBenefit(data.benefit),
        starts_at: data.startsAt ?? null,
        ends_at: data.endsAt ?? null,
      },
    );
  });

  const adjustStock = command(AdjustStock, (data, now) => {
    const { variantId, delta, reason } = data;
    return write(db, {
      operation: "adjustStock",
      input: data,
      condition: `EXISTS (SELECT 1 FROM commerce_variants v LEFT JOIN commerce_stock s ON s.variant_id=v.id
        WHERE v.id=? AND json_extract(v.fulfilment,'$.kind')='physical' AND s.revision IS ?
        AND COALESCE(s.on_hand,0)+? BETWEEN COALESCE(s.held,0) AND 9007199254740991)`,
      params: [variantId, data.revision, delta],
      statements: (revision) => [
        db
          .prepare(`INSERT INTO commerce_stock(variant_id,revision) SELECT ?,? WHERE ${guard}
          ON CONFLICT(variant_id) DO NOTHING`)
          .bind(variantId, revision, revision),
        db
          .prepare(`INSERT INTO commerce_stock_changes(variant_id,revision,kind,reason,delta,held_delta,created_at)
          SELECT ?,?,'adjustment',?,?,0,? WHERE ${guard}`)
          .bind(variantId, revision, reason, delta, now, revision),
      ],
    });
  });

  const issueGiftCard = command(IssueGiftCard, async (data, now) => {
    const hash = await digest(data.code);
    return write(db, {
      operation: "issueGiftCard",
      input: data,
      condition: `NOT EXISTS (SELECT 1 FROM commerce_gift_cards WHERE id=? OR code_hash=?)
        AND (? IS NULL OR ?>?)`,
      params: [data.id, hash, data.expiresAt ?? null, data.expiresAt ?? null, now],
      statements: (revision) => [
        db
          .prepare(`INSERT INTO commerce_gift_cards(id,code_hash,currency,expires_at,revision)
          SELECT ?,?,?,?,? WHERE ${guard}`)
          .bind(data.id, hash, data.currency, data.expiresAt ?? null, revision, revision),
        db
          .prepare(`INSERT INTO commerce_gift_changes(gift_card_id,revision,kind,delta,held_delta,created_at)
          SELECT ?,?,'issue',?,0,? WHERE ${guard}`)
          .bind(data.id, revision, data.amount, now, revision),
      ],
    });
  });

  const adjustGiftCard = command(AdjustGiftCard, (data, now) => {
    const { giftCardId, delta, reason } = data;
    return write(db, {
      operation: "adjustGiftCard",
      input: data,
      condition: `EXISTS (SELECT 1 FROM commerce_gift_cards WHERE id=? AND revision=?
        AND balance+? BETWEEN held AND 9007199254740991)`,
      params: [giftCardId, data.revision, delta],
      statements: (revision) => [
        db
          .prepare(`UPDATE commerce_gift_cards SET active=? WHERE id=? AND ${guard}`)
          .bind(Number(data.active), giftCardId, revision),
        db
          .prepare(`INSERT INTO commerce_gift_changes(gift_card_id,revision,kind,reason,delta,held_delta,created_at)
          SELECT ?,?,'adjustment',?,?,0,? WHERE ${guard}`)
          .bind(giftCardId, revision, reason, delta, now, revision),
      ],
    });
  });

  const overview = Effect.fnUntraced(function* (): Effect.fn.Return<Overview> {
    const catalogue = yield* Effect.promise(() => Catalogue.overview(db));
    const balances = yield* Effect.promise(() => Inventory.balances(db));
    return { ...catalogue, ...balances };
  });

  const stockChanges = (query: StockQuery) =>
    Schema.is(StockQuery)(query)
      ? Effect.promise(() => Inventory.stockChanges(db, query.variantId))
      : Effect.succeed([]);
  const giftChanges = (query: GiftQuery) =>
    Schema.is(GiftQuery)(query)
      ? Effect.promise(() => Inventory.giftChanges(db, query.giftCardId))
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
