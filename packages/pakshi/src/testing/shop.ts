import {
  categoriesCollection,
  productsCollection,
  type SiteDefinition as Definition,
} from "@repo/definition";
import { wireMoney, type Json } from "@repo/definition/wire";
import type { New, Money, ValueObject } from "@repo/module/site";
import type { createStaffClient } from "@repo/staff-client";

import type { SiteDefinition } from "../definition/site-definition.ts";
import type { ProductFields } from "../features/shop.ts";

interface NewProduct {
  readonly title: string;
  readonly variants: readonly {
    /** Such as { Size: "S" }. Leave it out for a product that comes in one kind. */
    readonly options?: { readonly [name: string]: string };
    readonly price: Money;
    /** The price before a sale. */
    readonly was?: Money;
    /** How many there are. Without it, this never runs out. */
    readonly stock?: number;
    /** The picture of just this one. */
    readonly image?: File;
    readonly sku?: string;
    readonly barcode?: string;
    readonly grams?: number;
    readonly hsCode?: string;
    /** For goods with another rate than the rest. */
    readonly taxClass?: string;
  }[];
  readonly images?: readonly File[];
  /** Pakshi makes the ones that aren't there yet. */
  readonly categories?: readonly string[];
}

export interface TestShop<S extends SiteDefinition> {
  /** Publishes a product as a member of staff would, in the first language of the site. */
  addProduct(
    product: NewProduct & New<ProductFields<S>>,
  ): Promise<{ id: string; variantIds: string[] }>;
  setPrice(variantId: string, price: Money): Promise<void>;
  /** How many buyers can have from now on, beside what they have ordered already. */
  setStock(variantId: string, stock: number): Promise<void>;
  /** A way of delivery to all countries of the shop, or to some. */
  addDelivery(delivery: {
    name: string;
    price: Money;
    /** Free if the things cost this much. */
    freeFrom?: Money;
    countries?: readonly string[];
    /** Tags of products that it doesn't take, such as "fuel". */
    notFor?: readonly string[];
    /** The buyer comes for it. */
    collects?: boolean;
  }): Promise<void>;
  addCode(
    code: {
      code: string;
      /** What the things have to cost. */
      least?: Money;
      from?: Date;
      until?: Date;
      /** How many orders can use it. */
      most?: number;
    } & ({ percent: number } | { amount: Money }),
  ): Promise<void>;
  /**
   * The buyer gets the email that a parcel was sent. `items` is what is in it, by the ID of the variant.
   * Without it, everything goes that still has to be sent and is there.
   */
  send(
    orderId: string,
    options?: { tracking?: string; items?: { readonly [variantId: string]: number } },
  ): Promise<void>;
  /** Some things of an order come back into the stock, by the ID of their variant. The buyer gets back what they paid for them. */
  takeBack(orderId: string, things: { readonly [variantId: string]: number }): Promise<void>;
  /** Cancels the order and gives everything back. */
  cancel(orderId: string): Promise<void>;
}

const wire = ({ minorUnits, currency }: Money) => wireMoney(minorUnits, currency);

/** Saves values in wire form, and publishes the entry. */
export type PutOnline = (
  entry: { readonly collection: string; readonly id: string },
  language: string,
  values: { readonly [name: string]: Json },
  /** The one that is there now. */
  revision: string | null,
  files?: readonly File[],
  beforePublish?: (id: string) => Promise<void>,
) => Promise<void>;

interface Studio {
  readonly definition: Definition;
  /** Publishes an entry in the first language of the site. */
  readonly publish: (
    collection: string,
    values: ValueObject,
    options?: { beforePublish: (id: string) => Promise<void> },
  ) => Promise<{ readonly id: string }>;
  readonly putOnline: PutOnline;
  readonly staff: ReturnType<typeof createStaffClient>;
  /** Waits until everything that follows from a change is done. */
  readonly settle: () => Promise<void>;
}

/** Does in Studio what staff do with a shop. */
export function shopAsStaff({ definition, publish, putOnline, staff, settle }: Studio) {
  const [language] = definition.languages;
  /** The product of each variant that a test made. */
  const products = new Map<string, string>();
  const categories = new Map<string, string>();

  const categoryOf = async (title: string) => {
    const known = categories.get(title);
    if (known !== undefined) return known;
    const { id } = await publish(categoriesCollection, { title });
    categories.set(title, id);
    return id;
  };
  const productOf = (variant: string) => {
    const product = products.get(variant);
    if (product === undefined)
      throw new Error("There is no variant with this ID. Use one of variantIds from addProduct.");
    return product;
  };
  const count = async (stock: readonly (readonly [variant: string, to: number | null])[]) => {
    const all = await staff.call("stock.of", {
      products: [...new Set(stock.map(([variant]) => productOf(variant)))],
    });
    await staff.call("stock.count", {
      once: crypto.randomUUID(),
      changes: stock.map(([variant, to]) => {
        const {
          onShelf = 0,
          promised = 0,
          revision = 0,
        } = all.find((one) => one.variant === variant) ?? {};
        return {
          product: productOf(variant),
          variant,
          revision,
          from: onShelf,
          to: to === null ? null : to + promised,
        };
      }),
    });
    await settle();
  };

  /** An order with the lines of these variants. */
  const linesOf = async (id: string, things: { readonly [variantId: string]: number }) => {
    const order = await staff.call("orders.get", { order: id });
    const asked = Object.entries(things).map(([variant, quantity]) => {
      const line = order.lines.find((one) => one.variant === variant);
      if (!line) throw new Error(`The order has no variant ${variant}.`);
      return { line: line.id, quantity };
    });
    return { order, things: asked };
  };

  return {
    async addProduct({
      variants,
      categories: titles = [],
      images = [],
      ...values
    }: NewProduct & ValueObject) {
      const categoryIds: string[] = [];
      for (const title of titles) categoryIds.push(await categoryOf(title));
      const made = variants.map(({ options = {}, price, was, stock = null, image, ...facts }) => ({
        stock,
        item: {
          id: crypto.randomUUID(),
          options: Object.entries(options).map(([name, value]) => ({ name, value })),
          price,
          was: was ?? null,
          image: image ?? null,
          ...facts,
        },
      }));
      const { id } = await publish(
        productsCollection,
        {
          ...values,
          images: images.map((image) => ({ image })),
          categoryIds,
          variants: made.map(({ item }) => item),
        },
        {
          beforePublish: async (product) => {
            for (const { item } of made) products.set(item.id, product);
            await count(made.map(({ item, stock }) => [item.id, stock]));
          },
        },
      );
      return { id, variantIds: made.map(({ item }) => item.id) };
    },
    async setPrice(variantId: string, price: Money) {
      const entry = { collection: productsCollection, id: productOf(variantId) };
      const { state, languages } = await staff.call("content.open", entry);
      const values = languages.find((one) => one.language === language)?.values ?? {};
      // SAFETY: Every product has this list, and Pakshi keeps the form of its items.
      const variants = values["variants"] as readonly { readonly id: string }[];
      const priced = variants.map((variant) =>
        variant.id === variantId ? { ...variant, price: wire(price) } : variant,
      );
      await putOnline(entry, language, { variants: priced }, state?.revision ?? null);
    },
    setStock: async (variantId: string, stock: number) => count([[variantId, stock]]),
    async addDelivery({
      name,
      price,
      freeFrom,
      notFor = [],
      collects = false,
      countries = collects ? [] : (definition.shop?.deliverTo ?? []),
    }: Parameters<TestShop<SiteDefinition>["addDelivery"]>[0]) {
      await staff.call("shop.save_delivery", {
        id: crypto.randomUUID(),
        name: { [language]: name },
        help: {},
        goesTo: countries,
        notTo: [],
        collects,
        price: { by: "order", price: wire(price) },
        freeFrom: freeFrom ? wire(freeFrom) : null,
        notFor,
      });
    },
    async addCode({
      code,
      least,
      from,
      until,
      most,
      ...takes
    }: Parameters<TestShop<SiteDefinition>["addCode"]>[0]) {
      await staff.call("shop.save_code", {
        code,
        takes: "amount" in takes ? { amount: wire(takes.amount) } : { percent: takes.percent },
        least: least ? wire(least) : null,
        from: from?.getTime() ?? null,
        until: until?.getTime() ?? null,
        most: most ?? null,
        isNew: true,
      });
    },
    async send(
      id: string,
      { tracking, items }: Parameters<TestShop<SiteDefinition>["send"]>[1] = {},
    ) {
      await staff.call("orders.send", {
        id,
        ...(items && { items: (await linesOf(id, items)).things }),
        tracking: tracking ?? null,
      });
      await settle();
    },
    async takeBack(id: string, things: { readonly [variantId: string]: number }) {
      const { order, things: asked } = await linesOf(id, things);
      // What hasn't left can only be left out.
      const froms = Map.groupBy(asked, ({ line }) =>
        order.lines.some(({ id: one, withBuyer }) => one === line && withBuyer > 0)
          ? ("buyer" as const)
          : ("shelf" as const),
      );
      for (const [from, some] of froms) {
        const restocked = some.map((thing) => ({ ...thing, restock: true }));
        const amount = await staff.call("orders.price_of", { id, things: restocked });
        const once = crypto.randomUUID();
        const taken = { id, once, from, things: restocked, amount };
        await staff.call("orders.take_back_and_refund", taken);
      }
      await settle();
    },
    async cancel(id: string) {
      await staff.call("orders.cancel", { id });
      await settle();
    },
  };
}
