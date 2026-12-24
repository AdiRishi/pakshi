import {
  fields,
  inMainUnit,
  inSmallestUnit,
  page,
  pageByOffset,
  type Database,
} from "@pakshi/runtime";
import { and, desc, eq, sql } from "drizzle-orm";
import { Clock, Effect, Option, Schema } from "effect";

import { productsIn } from "./price-lists.js";
import { listPrices, priceLists, prices, products, variants } from "./tables.js";
import { write } from "./writes.js";

const PriceKey = Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String]));
const decodeKey = Schema.decodeUnknownOption(PriceKey);
const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());
const time = (value: string | null) => (value === null ? null : Date.parse(value));

/** What staff enter on the first page. The names are those of its fields. */
const ListValues = Schema.Struct({
  /** A quote refuses a label with a space at its end, which a phone's keyboard likes to add. */
  title: Schema.Trim,
  percentOff: Schema.NullOr(Schema.Int),
  everything: Schema.Boolean,
  products: Schema.Array(Schema.String),
  audience: Schema.NullOr(Schema.String),
  startsAt: Schema.NullOr(Schema.String),
  endsAt: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
});
type ListValues = typeof ListValues.Type;
const decodeList = Schema.decodeUnknownEffect(ListValues);
const decodePrice = Schema.decodeUnknownEffect(
  Schema.Struct({ list: Schema.String, price: Schema.String, amount: Schema.Finite }),
);

/** A form leaves out what staff did not touch. */
const blank = {
  percentOff: null,
  everything: false,
  audience: null,
  startsAt: null,
  endsAt: null,
  active: true,
};

function problemsOf({ percentOff, everything, products, startsAt, endsAt }: ListValues) {
  const covers = everything || products.length > 0;
  return {
    ...(covers && percentOff === null && { percentOff: "required" }),
    ...(!covers && percentOff !== null && { products: "required" }),
    ...(startsAt !== null && endsAt !== null && startsAt >= endsAt && { endsAt: "invalid" }),
  };
}

function stateOf(
  {
    active,
    audience,
    startsAt,
    endsAt,
  }: Pick<typeof priceLists.$inferSelect, "active" | "audience" | "startsAt" | "endsAt">,
  groups: Readonly<Record<string, string>>,
  now: number,
) {
  if (!active) return "off";
  if (endsAt !== null && endsAt <= now) return "ended";
  if (audience !== null && !Object.hasOwn(groups, audience)) return "noGroup";
  return startsAt !== null && startsAt > now ? "scheduled" : "running";
}

/** Studio's pages for price lists and for the exact prices in them. */
export function priceListPages(
  database: Database["Service"],
  groups: Readonly<Record<string, string>>,
) {
  const { db, run } = database;
  const permission = "manage";

  type Ids = readonly string[] | undefined;
  /** Every price in the shop or the ones with these IDs, as "Harbour map, Folded, uk, 5 GBP". */
  const pricesTitled = Effect.fnUntraced(function* (ids: Ids) {
    const keys = ids?.flatMap((id) => Option.toArray(decodeKey(id)));
    const rows = yield* run(
      db
        .select({
          variantId: prices.variantId,
          market: prices.market,
          currency: prices.currency,
          amount: prices.amount,
          variant: variants.title,
          product: products.title,
        })
        .from(prices)
        .innerJoin(variants, eq(variants.id, prices.variantId))
        .innerJoin(products, eq(products.id, variants.productId))
        .where(
          keys &&
            sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(keys)}) wanted
              WHERE json_extract(wanted.value,'$[0]')=${prices.market}
              AND json_extract(wanted.value,'$[1]')=${prices.currency}
              AND json_extract(wanted.value,'$[2]')=${prices.variantId})`,
        )
        .orderBy(products.position, variants.position, prices.market, prices.currency),
    );
    return rows.map(({ variantId, market, currency, amount, variant, product }) => ({
      id: JSON.stringify([market, currency, variantId]),
      title: `${product}, ${variant}, ${market}, ${inMainUnit(amount, currency)} ${currency}`,
    }));
  });
  const among = (column: typeof products.id | typeof priceLists.id, ids: Ids) =>
    ids && sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  const titled = new Map(
    Object.entries({
      prices: pricesTitled,
      products: (ids: Ids) =>
        run(
          db
            .select({ id: products.id, title: products.title })
            .from(products)
            .where(among(products.id, ids))
            .orderBy(products.position),
        ),
      "price-lists": (ids: Ids) =>
        run(
          db
            .select({ id: priceLists.id, title: priceLists.title })
            .from(priceLists)
            .where(among(priceLists.id, ids))
            .orderBy(desc(priceLists.createdAt)),
        ),
    }),
  );
  const titles = Effect.fnUntraced(function* ({
    collection,
    ids,
    search = "",
  }: {
    readonly collection: string;
    readonly ids?: readonly string[];
    readonly search?: string;
  }) {
    const found = yield* titled.get(collection)?.(ids) ?? Effect.succeed([]);
    const text = search.trim().toLowerCase();
    return found.filter(({ title }) => title.toLowerCase().includes(text)).slice(0, 50);
  });

  const listValues = () =>
    db
      .select({
        id: priceLists.id,
        title: priceLists.title,
        percentOff: priceLists.percentOff,
        everything: priceLists.everything,
        products: productsIn,
        audience: priceLists.audience,
        startsAt: priceLists.startsAt,
        endsAt: priceLists.endsAt,
        active: priceLists.active,
        revision: priceLists.revision,
      })
      .from(priceLists);

  const saveList = Effect.fnUntraced(function* (
    id: string,
    revision: string | null,
    idempotencyKey: string,
    values: ListValues,
  ) {
    const errors = problemsOf(values);
    if (Object.keys(errors).length) return { status: "invalid", errors } as const;
    const now = yield* Clock.currentTimeMillis;
    const { title, percentOff, everything, audience, startsAt, endsAt, active } = values;
    const chosen = JSON.stringify(everything ? [] : values.products);
    const { status } = yield* write(database, {
      operation: "savePriceList",
      input: { ...values, idempotencyKey },
      condition: sql`(SELECT revision FROM commerce_price_lists WHERE id=${id}) IS ${revision}`,
      statements: (next, saved) => [
        db.run(sql`INSERT INTO commerce_price_lists
            (id,title,percent_off,everything,audience,starts_at,ends_at,active,created_at,revision)
          SELECT ${id},${title},${percentOff},${Number(everything)},${audience},${time(startsAt)},
            ${time(endsAt)},${Number(active)},${now},${next} WHERE ${saved}
          ON CONFLICT(id) DO UPDATE SET title=excluded.title,percent_off=excluded.percent_off,
            everything=excluded.everything,audience=excluded.audience,starts_at=excluded.starts_at,
            ends_at=excluded.ends_at,active=excluded.active,revision=excluded.revision`),
        db.run(sql`DELETE FROM commerce_list_products WHERE list_id=${id} AND ${saved}`),
        db.run(sql`INSERT INTO commerce_list_products(list_id,product_id)
          SELECT ${id},id FROM commerce_products
          WHERE id IN (SELECT value FROM json_each(${chosen})) AND ${saved}`),
      ],
    });
    return { status: status === "saved" ? "saved" : "conflict" } as const;
  });

  const names = Object.keys(groups);
  const [first, ...others] = names;
  const lists = page("price-lists", {
    label: { en: "Price lists", fr: "Listes de prix" },
    permission,
    fields: {
      title: fields.text({
        label: { en: "Name", fr: "Nom" },
        description: {
          en: "Buyers can see it beside the lower price, as in Christmas sale.",
          fr: "Les acheteurs peuvent le voir à côté du prix réduit, comme Soldes de Noël.",
        },
        required: true,
        maxLength: 256,
      }),
      state: fields.select(["running", "scheduled", "ended", "off", "noGroup"], {
        label: { en: "Now", fr: "Maintenant" },
        optionLabels: {
          running: { en: "Running", fr: "En cours" },
          scheduled: { en: "Not started yet", fr: "Pas encore commencée" },
          ended: { en: "Ended", fr: "Terminée" },
          off: { en: "Switched off", fr: "Désactivée" },
          noGroup: {
            en: "Its group was removed from the site",
            fr: "Son groupe a été retiré du site",
          },
        },
        readOnly: true,
      }),
      percentOff: fields.integer({
        label: { en: "Percent off", fr: "Remise en pourcentage" },
        description: {
          en: "Counts from the normal price. Leave it empty for a list of exact prices only.",
          fr: "À partir du prix normal. Laissez vide pour une liste de prix exacts uniquement.",
        },
        min: 1,
        max: 99,
      }),
      everything: fields.boolean({
        label: { en: "Everything in the store", fr: "Toute la boutique" },
        default: false,
      }),
      products: fields.reference("products", {
        label: { en: "Only these products", fr: "Seulement ces produits" },
        many: true,
      }),
      ...(first !== undefined && {
        audience: fields.select([first, ...others], {
          label: { en: "Only for", fr: "Seulement pour" },
          description: {
            en: "Staff add people to a group under Access.",
            fr: "L'équipe ajoute des personnes à un groupe sous Accès.",
          },
          emptyLabel: { en: "Everyone", fr: "Tout le monde" },
          optionLabels: groups,
        }),
      }),
      startsAt: fields.datetime({ label: { en: "Starts", fr: "Début" } }),
      endsAt: fields.datetime({ label: { en: "Ends", fr: "Fin" } }),
      active: fields.boolean({ label: { en: "Switched on", fr: "Activée" }, default: true }),
    },
    empty: {
      en: "No price lists yet. Add one for a sale, or for a group of customers.",
      fr: "Aucune liste de prix. Ajoutez-en une pour des soldes ou pour un groupe de clients.",
    },
    titles,
    list: pageByOffset(
      Effect.fnUntraced(function* (range) {
        const now = yield* Clock.currentTimeMillis;
        return (yield* run(
          listValues()
            .orderBy(desc(priceLists.createdAt), priceLists.id)
            .limit(range.limit)
            .offset(range.offset),
        )).map(({ revision, ...row }) => ({
          ...row,
          startsAt: iso(row.startsAt),
          endsAt: iso(row.endsAt),
          state: stateOf(row, groups, now),
          version: revision,
        }));
      }),
    ),
    create: Effect.fnUntraced(function* ({ key, values }) {
      const list = yield* decodeList({ ...blank, ...values, products: values.products ?? [] });
      return yield* saveList(crypto.randomUUID(), null, key, list);
    }),
    update: Effect.fnUntraced(function* ({ id, version = "", changes }) {
      const [row] = yield* run(listValues().where(eq(priceLists.id, id)));
      if (!row) return { status: "missing" } as const;
      const current = { ...row, startsAt: iso(row.startsAt), endsAt: iso(row.endsAt) };
      const list = yield* decodeList({
        ...current,
        ...changes,
        products: changes.products === undefined ? row.products : (changes.products ?? []),
      });
      return yield* saveList(id, version, crypto.randomUUID(), list);
    }),
    delete: {
      confirm: {
        en: "This also deletes its exact prices. Buyers with an open quote keep their price.",
        fr: "Cela supprime aussi ses prix exacts. Les acheteurs qui ont un devis en cours gardent leur prix.",
      },
      run: Effect.fnUntraced(function* ({ id, version = "" }) {
        const { status } = yield* write(database, {
          operation: "deletePriceList",
          owner: id,
          input: { idempotencyKey: version },
          condition: sql`EXISTS (SELECT 1 FROM commerce_price_lists
            WHERE id=${id} AND revision=${version})`,
          statements: (_revision, saved) => [
            db.run(sql`DELETE FROM commerce_list_products WHERE list_id=${id} AND ${saved}`),
            db.run(sql`DELETE FROM commerce_list_prices WHERE list_id=${id} AND ${saved}`),
            db.run(sql`DELETE FROM commerce_price_lists WHERE id=${id} AND ${saved}`),
          ],
        });
        return { status: status === "saved" ? "deleted" : "conflict" } as const;
      }),
    },
  });

  const savePrice = Effect.fnUntraced(function* (
    id: string,
    revision: string | null,
    idempotencyKey: string,
    values: Effect.Success<ReturnType<typeof decodePrice>>,
  ) {
    const key = decodeKey(values.price);
    if (Option.isNone(key)) return { status: "invalid", errors: { price: "reference" } } as const;
    const [market, currency, variantId] = key.value;
    const amount = inSmallestUnit(values.amount, currency);
    if (!amount) return { status: "invalid", errors: { amount: "invalid" } } as const;
    const now = yield* Clock.currentTimeMillis;
    return yield* write(database, {
      operation: "saveListPrice",
      input: { ...values, idempotencyKey },
      condition: sql`(SELECT revision FROM commerce_list_prices WHERE id=${id}) IS ${revision}
        AND EXISTS (SELECT 1 FROM commerce_price_lists WHERE id=${values.list})
        AND EXISTS (SELECT 1 FROM commerce_prices
          WHERE market=${market} AND currency=${currency} AND variant_id=${variantId})`,
      statements: (next, saved) => [
        db.run(sql`INSERT INTO commerce_list_prices
            (id,list_id,variant_id,market,currency,amount,created_at,revision)
          SELECT ${id},${values.list},${variantId},${market},${currency},${amount},${now},${next}
          WHERE ${saved}
          ON CONFLICT(id) DO UPDATE SET list_id=excluded.list_id,variant_id=excluded.variant_id,
            market=excluded.market,currency=excluded.currency,amount=excluded.amount,
            revision=excluded.revision`),
      ],
    }).pipe(
      Effect.map(({ status }) => ({ status: status === "saved" ? "saved" : "conflict" }) as const),
      Effect.catchIf(
        ({ constraint }) => constraint?.kind === "unique",
        () => Effect.succeed({ status: "duplicate", fields: ["list", "price"] } as const),
      ),
    );
  });

  const exact = page("list-prices", {
    label: { en: "Exact prices", fr: "Prix exacts" },
    permission,
    fields: {
      title: fields.text({ label: { en: "Variant", fr: "Variante" }, readOnly: true }),
      list: fields.reference("price-lists", {
        label: { en: "Price list", fr: "Liste de prix" },
        required: true,
      }),
      price: fields.reference("prices", {
        label: { en: "Variant and region", fr: "Variante et région" },
        description: {
          en: "The normal price is at the end.",
          fr: "Le prix normal est indiqué à la fin.",
        },
        required: true,
      }),
      amount: fields.number({
        label: { en: "Price in the list", fr: "Prix dans la liste" },
        description: {
          en: "In that region's currency, as in 7.50. Buyers never pay more than the normal price.",
          fr: "Dans la devise de cette région, comme 7,50. Les acheteurs ne paient jamais plus que le prix normal.",
        },
        required: true,
        min: 0,
      }),
    },
    empty: {
      en: "No exact prices yet. A list with a percentage doesn't need any.",
      fr: "Aucun prix exact. Une liste avec un pourcentage n'en a pas besoin.",
    },
    titles,
    list: pageByOffset(({ limit, offset }) =>
      Effect.map(
        run(
          db
            .select({
              price: listPrices,
              title: sql<string>`${products.title} || ', ' || ${variants.title}`,
            })
            .from(listPrices)
            .innerJoin(variants, eq(variants.id, listPrices.variantId))
            .innerJoin(products, eq(products.id, variants.productId))
            .orderBy(desc(listPrices.createdAt), listPrices.id)
            .limit(limit)
            .offset(offset),
        ),
        (rows) =>
          rows.map(
            ({ title, price: { id, listId, variantId, market, currency, amount, revision } }) => ({
              id,
              title,
              list: listId,
              price: JSON.stringify([market, currency, variantId]),
              amount: inMainUnit(amount, currency),
              version: revision,
            }),
          ),
      ),
    ),
    create: ({ key, values }) =>
      Effect.flatMap(decodePrice(values), (price) =>
        savePrice(crypto.randomUUID(), null, key, price),
      ),
    update: Effect.fnUntraced(function* ({ id, version = "", changes }) {
      const [row] = yield* run(db.select().from(listPrices).where(eq(listPrices.id, id)));
      if (!row) return { status: "missing" } as const;
      const price = yield* decodePrice({
        list: row.listId,
        price: JSON.stringify([row.market, row.currency, row.variantId]),
        amount: inMainUnit(row.amount, row.currency),
        ...changes,
      });
      return yield* savePrice(id, version, crypto.randomUUID(), price);
    }),
    delete: Effect.fnUntraced(function* ({ id, version = "" }) {
      const [gone] = yield* run(
        db
          .delete(listPrices)
          .where(and(eq(listPrices.id, id), eq(listPrices.revision, version)))
          .returning({ id: listPrices.id }),
      );
      return { status: gone ? "deleted" : "conflict" } as const;
    }),
  });

  return [lists, exact];
}
