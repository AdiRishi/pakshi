import {
  categoriesCollection,
  productsCollection,
  wireMoney,
  type SiteDefinition as Definition,
} from "@repo/definition";
import type { createStaffClient } from "@repo/staff-client";

import { encodeFields } from "../data/encode.ts";
import type { New } from "../data/field-values.ts";
import type { Money } from "../data/money.ts";
import type { ValueObject } from "../data/value.ts";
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
  setStock(variantId: string, stock: number): Promise<void>;
  /** A way of delivery to all countries of the shop, or to some. */
  addDelivery(delivery: {
    name: string;
    price: Money;
    /** Free if the things cost this much. */
    freeFrom?: Money;
    countries?: readonly string[];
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
  /** The buyer gets the email that their order was sent. */
  send(orderId: string, options?: { trackingUrl?: string }): Promise<void>;
  /** Some things of an order come back into the stock, by the ID of their variant. The buyer gets back what they paid for them. */
  takeBack(orderId: string, things: { readonly [variantId: string]: number }): Promise<void>;
  /** Cancels the order and gives everything back. */
  cancel(orderId: string): Promise<void>;
}

const wire = ({ minor, currency }: Money) => wireMoney(minor, currency);

interface Studio {
  readonly definition: Definition;
  readonly staff: ReturnType<typeof createStaffClient>;
  /** Waits until everything that follows from a change is done. */
  readonly settle: () => Promise<void>;
}

/** Does in Studio what staff do with a shop. */
export function shopAsStaff({ definition, staff, settle }: Studio) {
  const [language] = definition.languages;
  /** The product of each variant that a test made. */
  const products = new Map<string, string>();
  const categories = new Map<string, string>();

  const publish = async (
    collection: string,
    id: string,
    values: ValueObject,
    before: string | null = null,
  ) => {
    const files: File[] = [];
    const entry = { collection, id };
    const { fields = {} } = definition.collections[collection] ?? {};
    const { revision } = await staff.call(
      "content.save_draft",
      {
        ...entry,
        language,
        values: encodeFields(fields, values, { name: collection, files }),
        seo: null,
        revision: before,
      },
      files,
    );
    await staff.call("content.publish", { ...entry, languages: [language], revision });
    await settle();
  };
  const categoryOf = async (title: string) => {
    const known = categories.get(title);
    if (known !== undefined) return known;
    const id = crypto.randomUUID();
    await publish(categoriesCollection, id, { title });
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
    const all = await staff.call("shop.stock", {
      products: [...new Set(stock.map(([variant]) => productOf(variant)))],
    });
    await staff.call("shop.change_stock", {
      once: crypto.randomUUID(),
      changes: stock.map(([variant, to]) => ({
        product: productOf(variant),
        variant,
        from: all.find((one) => one.variant === variant)?.stock ?? null,
        to,
      })),
    });
    await settle();
  };

  return {
    async addProduct({
      variants,
      categories: titles = [],
      images = [],
      ...values
    }: NewProduct & ValueObject) {
      const id = crypto.randomUUID();
      const categoryIds: string[] = [];
      for (const title of titles) categoryIds.push(await categoryOf(title));
      const made = variants.map(({ options = {}, price, was, stock = null }) => ({
        stock,
        item: {
          id: crypto.randomUUID(),
          options: Object.entries(options).map(([name, value]) => ({ name, value })),
          price,
          was: was ?? null,
        },
      }));
      await publish(productsCollection, id, {
        ...values,
        images: images.map((image) => ({ image })),
        categoryIds,
        variants: made.map(({ item }) => item),
      });
      for (const { item } of made) products.set(item.id, id);
      await count(made.map(({ item, stock }) => [item.id, stock]));
      return { id, variantIds: made.map(({ item }) => item.id) };
    },
    async setPrice(variantId: string, price: Money) {
      const entry = { collection: productsCollection, id: productOf(variantId) };
      const { state, languages } = await staff.call("content.open", entry);
      const values = languages.find((one) => one.language === language)?.values ?? {};
      // SAFETY: Every product has this list, and Pakshi keeps the form of its items.
      const variants = values["variants"] as readonly { readonly id: string }[];
      const { revision } = await staff.call("content.save_draft", {
        ...entry,
        language,
        values: {
          variants: variants.map((variant) =>
            variant.id === variantId ? { ...variant, price: wire(price) } : variant,
          ),
        },
        seo: null,
        revision: state?.revision ?? null,
      });
      await staff.call("content.publish", { ...entry, languages: [language], revision });
      await settle();
    },
    setStock: async (variantId: string, stock: number) => count([[variantId, stock]]),
    async addDelivery({
      name,
      price,
      freeFrom,
      collects = false,
      countries = collects ? [] : (definition.shop?.deliverTo ?? []),
    }: Parameters<TestShop<SiteDefinition>["addDelivery"]>[0]) {
      await staff.call("shop.save_delivery", {
        id: crypto.randomUUID(),
        name: { [language]: name },
        help: {},
        countries,
        collects,
        price: wire(price),
        freeFrom: freeFrom ? wire(freeFrom) : null,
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
    async send(id: string, { trackingUrl }: { trackingUrl?: string } = {}) {
      await staff.call("shop.mark_sent", { id, trackingUrl: trackingUrl ?? null });
      await settle();
    },
    async takeBack(id: string, things: { readonly [variantId: string]: number }) {
      const { lines } = await staff.call("shop.order", { id });
      const asked = Object.entries(things).map(([variant, quantity]) => {
        const line = lines.find((one) => one.variant === variant);
        if (!line) throw new Error(`The order has no variant ${variant}.`);
        return { line: line.id, quantity, restock: true };
      });
      const amount = await staff.call("shop.price_things", { id, things: asked });
      await staff.call("shop.take_back_and_refund", {
        id,
        once: crypto.randomUUID(),
        things: asked,
        amount,
      });
      await settle();
    },
    async cancel(id: string) {
      await staff.call("shop.cancel_order", { id });
      await settle();
    },
  };
}
