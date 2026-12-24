import type { Media } from "@pakshi/media-service";
import type { Payments } from "@pakshi/payment-service";
import type { Database, DatabaseError, Statement } from "@pakshi/runtime";
import type {
  AdjustGiftCard,
  AdjustStock,
  Arrange,
  DeleteCategory,
  GiftQuery,
  IssueGiftCard,
  Overview,
  SaveCategory,
  SaveDiscount,
  SavePrice,
  SaveProduct,
  SaveResult,
  SaveShipping,
  SaveTax,
  SaveVariant,
  StockQuery,
} from "@repo/commerce-contract";
import { imageTypes } from "@repo/fields";
import { sql, type SQL } from "drizzle-orm";
import { Clock, Effect } from "effect";

import * as Balances from "./balances.js";
import * as Catalogue from "./catalogue.js";
import { digest, write } from "./writes.js";

type Fields = Readonly<Record<string, string | number | null>>;

export function staffOperations(
  database: Database["Service"],
  { stocked }: Payments["Service"],
  media: Media["Service"] | undefined,
) {
  const { db, run } = database;
  function save(
    table: string,
    input: Pick<SaveProduct, "revision" | "idempotencyKey">,
    key: Fields,
    fields: Fields,
    {
      requires = sql`1`,
      placed = false,
      also = () => [],
    }: {
      readonly requires?: SQL;
      /** Whether staff arrange these. A new one goes last. */
      readonly placed?: boolean;
      /** Writes that belong to it. Each needs `saved` in its condition. */
      readonly also?: (saved: SQL) => readonly Statement[];
    } = {},
  ) {
    const list = (parts: SQL[]) => sql.join(parts, sql`,`);
    const names = (row: Fields) => Object.keys(row).map((name) => sql`${sql.identifier(name)}`);
    const values = Object.values({ ...key, ...fields }).map((value) => sql`${value}`);
    const target = sql.identifier(table);
    const last = sql`SELECT COALESCE(MAX(position),0)+1 FROM ${target}`;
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
        db.run(sql`INSERT INTO ${target}
            (${list(names({ ...key, ...fields }))},revision${placed ? sql`,position` : sql``})
          SELECT ${list(values)},${revision}${placed ? sql`,(${last})` : sql``} WHERE ${saved}
          ON CONFLICT (${list(names(key))}) DO UPDATE SET ${list(updates)},revision=excluded.revision`),
        ...also(saved),
      ],
    });
  }

  const saveProduct = Effect.fnUntraced(function* (data: SaveProduct) {
    const images = data.images.map((id) => ({ id, accept: imageTypes }));
    const result = yield* save(
      "commerce_products",
      data,
      { id: data.id },
      {
        title: data.title,
        description: data.description,
        active: Number(data.active),
      },
      {
        placed: true,
        requires: sql`NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(data.categories)}) AS wanted
          WHERE wanted.value NOT IN (SELECT id FROM commerce_categories))
          AND ${media?.present(images) ?? sql`${images.length}=0`}`,
        also: (saved) => [
          db.run(sql`DELETE FROM commerce_product_categories
            WHERE product_id=${data.id} AND ${saved}`),
          db.run(sql`INSERT INTO commerce_product_categories(product_id,category_id)
            SELECT ${data.id},value FROM json_each(${JSON.stringify(data.categories)}) WHERE ${saved}`),
          // Without Media the images are hidden, not gone, so they come back with it.
          ...(media
            ? [
                db.run(sql`DELETE FROM commerce_product_images
                  WHERE product_id=${data.id} AND ${saved}`),
                db.run(sql`INSERT INTO commerce_product_images(product_id,position,image_id)
                  SELECT ${data.id},key,value FROM json_each(${JSON.stringify(data.images)})
                  WHERE ${saved}`),
              ]
            : []),
        ],
      },
    );
    if (result.status !== "conflict" || !images.length) return result;
    const usable = media && !(yield* media.missing(images)).size;
    return usable ? result : ({ status: "invalid" } as const);
  });

  const saveCategory = (data: SaveCategory) =>
    save("commerce_categories", data, { id: data.id }, { title: data.title }, { placed: true });

  const deleteCategory = ({ id, ...input }: DeleteCategory) =>
    write(database, {
      operation: "deleteCategory",
      owner: id,
      input,
      condition: sql`EXISTS (SELECT 1 FROM commerce_categories
        WHERE id=${id} AND revision=${input.revision})`,
      statements: (_revision, saved) => [
        db.run(sql`DELETE FROM commerce_product_categories WHERE category_id=${id} AND ${saved}`),
        db.run(sql`DELETE FROM commerce_categories WHERE id=${id} AND ${saved}`),
      ],
    });

  /** One statement, however long the list is. */
  const arrange = ({ kind, ids }: Arrange) => {
    const target = sql.identifier(`commerce_${kind}`);
    return Effect.as(
      run(
        db.run(sql`UPDATE ${target} SET position=place.key
          FROM json_each(${JSON.stringify(ids)}) AS place WHERE ${target}.id=place.value`),
      ),
      null,
    );
  };

  const saveVariant = (data: SaveVariant) =>
    save(
      "commerce_variants",
      data,
      { id: data.id },
      {
        product_id: data.productId,
        title: data.title,
        sku: data.sku ?? null,
        // SQLite only ignores the capitals of A to Z.
        sku_key: data.sku?.normalize().toLowerCase() ?? null,
        active: Number(data.active),
        fulfilment: JSON.stringify(data.fulfilment),
        tax_class: data.taxClass,
      },
      {
        placed: true,
        requires: sql`EXISTS (SELECT 1 FROM commerce_products WHERE id=${data.productId})`,
      },
    ).pipe(
      // Two people can choose the same code at once, so the index decides.
      Effect.catchIf(
        ({ constraint }) => constraint?.kind === "unique",
        () => Effect.succeed({ status: "duplicate" } as const),
      ),
    );

  const savePrice = (data: SavePrice) =>
    save(
      "commerce_prices",
      data,
      {
        market: data.market,
        currency: data.currency,
        variant_id: data.variantId,
      },
      { amount: data.amount, active: Number(data.active) },
      { requires: sql`EXISTS (SELECT 1 FROM commerce_variants WHERE id=${data.variantId})` },
    );

  const saveTax = (data: SaveTax) =>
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
    );

  const saveShipping = (data: SaveShipping) =>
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
    );

  const saveDiscount = (data: SaveDiscount): Effect.Effect<SaveResult, DatabaseError> => {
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
  };

  const adjustStock = Effect.fnUntraced(function* (data: AdjustStock) {
    const now = yield* Clock.currentTimeMillis;
    const { variantId, delta, reason } = data;
    const wake = delta > 0 ? [yield* stocked] : [];
    return yield* write(database, {
      operation: "adjustStock",
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_variants v LEFT JOIN commerce_stock s ON s.variant_id=v.id
        WHERE v.id=${variantId} AND json_extract(v.fulfilment,'$.kind')='physical' AND s.revision IS ${data.revision}
        AND COALESCE(s.on_hand,0)+${delta} BETWEEN COALESCE(s.held,0) AND 9007199254740991)`,
      statements: (revision, saved) => [
        db.run(sql`INSERT INTO commerce_stock(variant_id,revision)
          SELECT ${variantId},${revision} WHERE ${saved} ON CONFLICT(variant_id) DO NOTHING`),
        ...Balances.moveStock(
          database,
          { revision, kind: "adjustment", reason, now },
          sql`SELECT ${variantId},${delta},0 WHERE ${saved}`,
        ),
        ...wake,
      ],
    });
  });

  const issueGiftCard = Effect.fnUntraced(function* (data: IssueGiftCard) {
    const now = yield* Clock.currentTimeMillis;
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
        ...Balances.moveCredit(
          database,
          { revision, kind: "issue", now },
          sql`SELECT ${id},${amount},0 WHERE ${saved}`,
        ),
      ],
    });
  });

  const adjustGiftCard = Effect.fnUntraced(function* (data: AdjustGiftCard) {
    const now = yield* Clock.currentTimeMillis;
    const { giftCardId, delta, reason } = data;
    return yield* write(database, {
      operation: "adjustGiftCard",
      input: data,
      condition: sql`EXISTS (SELECT 1 FROM commerce_gift_cards WHERE id=${giftCardId} AND revision=${data.revision}
        AND balance+${delta} BETWEEN held AND 9007199254740991)`,
      statements: (revision, saved) => [
        db.run(sql`UPDATE commerce_gift_cards SET active=${Number(data.active)}
          WHERE id=${giftCardId} AND ${saved}`),
        ...Balances.moveCredit(
          database,
          { revision, kind: "adjustment", reason, now },
          sql`SELECT ${giftCardId},${delta},0 WHERE ${saved}`,
        ),
      ],
    });
  });

  const overview = Effect.fnUntraced(function* (): Effect.fn.Return<Overview, DatabaseError> {
    return {
      ...(yield* Catalogue.overview(database, media)),
      ...(yield* Balances.balances(database)),
    };
  });

  const stockChanges = ({ variantId }: StockQuery) => Balances.stockHistory(database, variantId);
  const giftChanges = ({ giftCardId }: GiftQuery) => Balances.giftHistory(database, giftCardId);

  return {
    overview,
    arrange,
    saveCategory,
    deleteCategory,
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
