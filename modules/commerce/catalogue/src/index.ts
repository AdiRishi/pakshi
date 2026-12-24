import type { D1Database } from "@cloudflare/workers-types";
import {
  CatalogueItem,
  Discount,
  Fulfilment,
  Price,
  Product,
  ShippingRule,
  TaxRule,
  Variant,
  type Cart,
  type CatalogueQuery,
} from "@repo/commerce-contract";
import { Schema } from "effect";

export const tables = [
  `CREATE TABLE IF NOT EXISTS commerce_products (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
    active INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_variants (
    id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES commerce_products(id),
    title TEXT NOT NULL, fulfilment TEXT NOT NULL, tax_class TEXT NOT NULL, active INTEGER NOT NULL, revision TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_prices (
    variant_id TEXT NOT NULL REFERENCES commerce_variants(id),
    market TEXT NOT NULL, currency TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,variant_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_tax (
    market TEXT NOT NULL, currency TEXT NOT NULL, country TEXT NOT NULL, mode TEXT NOT NULL,
    rates TEXT NOT NULL, tax_shipping INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_shipping (
    market TEXT NOT NULL, currency TEXT NOT NULL, id TEXT NOT NULL,
    kind TEXT NOT NULL, label TEXT NOT NULL, amount INTEGER NOT NULL, free_above INTEGER,
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS commerce_discounts (
    market TEXT NOT NULL, currency TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL,
    minimum_subtotal INTEGER NOT NULL, benefit TEXT NOT NULL, starts_at INTEGER, ends_at INTEGER,
    active INTEGER NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY(market,currency,code)
  ) STRICT`,
];

const active = Schema.BooleanFromBit;
const fulfilment = Schema.fromJsonString(Fulfilment);
const benefit = Schema.fromJsonString(Discount.fields.benefit);
const rates = Schema.fromJsonString(TaxRule.fields.rates);
export const encodeRates = Schema.encodeSync(rates);
export const encodeFulfilment = Schema.encodeSync(fulfilment);
export const encodeBenefit = Schema.encodeSync(benefit);

const products = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ ...Product.fields, active })),
);
const variants = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ ...Variant.fields, active, fulfilment })),
);
const prices = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ ...Price.fields, active })));
const taxes = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ ...TaxRule.fields, rates, taxShipping: active })),
);
const shippingRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...ShippingRule.fields,
      active,
      freeAbove: Schema.NullOr(Schema.Natural),
    }),
  ),
);
const discountRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...Discount.fields,
      active,
      benefit,
      startsAt: Schema.NullOr(Schema.Natural),
      endsAt: Schema.NullOr(Schema.Natural),
    }),
  ),
);

function shipping(rows: ReturnType<typeof shippingRows>): ShippingRule[] {
  return rows.map(({ freeAbove, ...method }) =>
    freeAbove === null ? method : { ...method, freeAbove },
  );
}

function discounts(rows: ReturnType<typeof discountRows>): Discount[] {
  return rows.map(({ startsAt, endsAt, ...rule }) => {
    const timed = startsAt === null ? rule : { ...rule, startsAt };
    return endsAt === null ? timed : { ...timed, endsAt };
  });
}

const taxQuery = `SELECT market,currency,country,mode,rates,tax_shipping AS taxShipping,revision FROM commerce_tax`;
const shippingQuery = `SELECT market,currency,id,kind,label,amount,free_above AS freeAbove,active,revision FROM commerce_shipping`;
const discountQuery = `SELECT market,currency,code,label,minimum_subtotal AS minimumSubtotal,benefit,
  starts_at AS startsAt,ends_at AS endsAt,active,revision FROM commerce_discounts`;
type Database = Pick<D1Database, "prepare" | "batch">;

export async function overview(db: Database) {
  const [product, variant, price, tax, method, discount] = await db.batch([
    db.prepare("SELECT * FROM commerce_products ORDER BY id"),
    db.prepare(
      "SELECT id,product_id AS productId,title,fulfilment,tax_class AS taxClass,active,revision FROM commerce_variants ORDER BY id",
    ),
    db.prepare(
      "SELECT variant_id AS variantId,market,currency,amount,active,revision FROM commerce_prices ORDER BY market,currency,variant_id",
    ),
    db.prepare(taxQuery + " ORDER BY market,currency"),
    db.prepare(shippingQuery + " ORDER BY market,currency,id"),
    db.prepare(discountQuery + " ORDER BY market,currency,code"),
  ]);
  return {
    products: products(product?.results),
    variants: variants(variant?.results),
    prices: prices(price?.results),
    taxes: taxes(tax?.results),
    shipping: shipping(shippingRows(method?.results)),
    discounts: discounts(discountRows(discount?.results)),
  };
}

const item = Schema.Struct({ ...CatalogueItem.fields, fulfilment });
const items = Schema.decodeUnknownSync(Schema.Array(item));
const offers = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...item.fields,
      variantRevision: Variant.fields.revision,
    }),
  ),
);
export type Offer = ReturnType<typeof offers>[number];

const listing = `SELECT p.id AS productId,v.id AS variantId,p.title,v.title AS variantTitle,
    p.description,v.fulfilment,v.tax_class AS taxClass,v.revision AS variantRevision,r.amount AS unitPrice,
    CASE WHEN json_extract(v.fulfilment,'$.kind')='physical'
      THEN COALESCE(s.on_hand-s.held,0) END AS available
  FROM commerce_prices r
  JOIN commerce_variants v ON v.id=r.variant_id
  JOIN commerce_products p ON p.id=v.product_id
  LEFT JOIN commerce_stock s ON s.variant_id=v.id
  WHERE r.market=? AND r.currency=? AND r.active=1 AND v.active=1 AND p.active=1`;

export async function catalogue(db: Database, { market, currency }: CatalogueQuery) {
  const [products, tax, methods] = await db.batch([
    db.prepare(listing + " ORDER BY p.id,v.id").bind(market, currency),
    db.prepare(taxQuery + " WHERE market=? AND currency=?").bind(market, currency),
    db
      .prepare(shippingQuery + " WHERE market=? AND currency=? AND active=1 ORDER BY id")
      .bind(market, currency),
  ]);
  return {
    market,
    currency,
    items: items(products?.results),
    tax: taxes(tax?.results)[0] ?? null,
    shipping: shipping(shippingRows(methods?.results)),
  };
}

export async function terms(
  db: Database,
  { market, currency, lines, discountCode, delivery }: Cart,
) {
  const [products, tax, methods, rules] = await db.batch([
    db
      .prepare(listing + " AND v.id IN (SELECT value FROM json_each(?))")
      .bind(market, currency, JSON.stringify(lines.map((line) => line.variantId))),
    db.prepare(taxQuery + " WHERE market=? AND currency=?").bind(market, currency),
    db
      .prepare(shippingQuery + " WHERE market=? AND currency=? AND active=1 AND id=?")
      .bind(market, currency, delivery?.methodId ?? null),
    db
      .prepare(discountQuery + " WHERE market=? AND currency=? AND active=1 AND code=?")
      .bind(market, currency, discountCode ?? null),
  ]);
  return {
    offers: new Map(offers(products?.results).map((offer) => [offer.variantId, offer])),
    tax: taxes(tax?.results)[0],
    method: shipping(shippingRows(methods?.results))[0],
    discount: discounts(discountRows(rules?.results))[0],
  };
}
