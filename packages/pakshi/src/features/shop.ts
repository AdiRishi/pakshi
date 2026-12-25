import type { OnPage } from "../data/entries.ts";
import type { Read, Simplify } from "../data/field-values.ts";
import type { Fields } from "../data/fields.ts";
import type { Money } from "../data/money.ts";
import type { ValueObject } from "../data/value.ts";
import type { ImageValue, RichTextValue } from "../data/values.ts";
import type { SiteDefinition, Language, Several } from "../definition/site-definition.ts";
import { currentContext } from "../runtime/context.ts";
import { languageOf, type Scope } from "../scope.ts";

export type ProductFields<S extends SiteDefinition> = S["shop"] extends {
  fields: infer F extends Fields;
}
  ? F
  : {};
type OnShopPage<S extends SiteDefinition> = S["shop"] extends { path: string } ? OnPage : unknown;
export interface ProductBase {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: RichTextValue;
  readonly images: readonly ImageValue[];
  readonly categories: readonly Category[];
  /** The lowest price of its variants. */
  readonly from: Money;
  /** Such as [{ name: "Size", values: ["S", "M"] }]. Empty when there is one variant. */
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly variants: readonly Variant[];
}
export interface Category {
  /** Names it in an address, and in `products.list({ category })`. */
  readonly slug: string;
  readonly title: string;
}
export interface Variant {
  readonly id: string;
  /** Such as { Size: "S" }. */
  readonly options: { readonly [name: string]: string };
  readonly price: Money;
  /** The price before a sale, or `null`. */
  readonly was: Money | null;
  /** The picture of just this one, such as the red jumper, or `null`. */
  readonly image: ImageValue | null;
  readonly inStock: boolean;
}
export interface Cart {
  readonly lines: readonly {
    readonly id: string;
    readonly variantId: string;
    readonly title: string;
    readonly options: { readonly [name: string]: string };
    readonly image: ImageValue | null;
    readonly quantity: number;
    readonly total: Money;
    /** What to tell the buyer, such as "Only 2 left", or `null`. */
    readonly problem: string | null;
    readonly note: string | null;
  }[];
  /** The number of things in it. */
  readonly count: number;
  readonly discount: { readonly code: string; readonly amount: Money } | null;
  /** What to tell the buyer about the code they typed, or `null`. */
  readonly codeProblem: string | null;
  /** For what can be bought now, without delivery, which the buyer chooses at checkout. */
  readonly total: Money;
}
/** What the buyer left out is an empty text. */
export interface Address {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  /** Such as "GB". */
  readonly country: string;
}
export interface Order {
  readonly id: string;
  /** Short, for people: "1042". */
  readonly number: string;
  readonly status: "paid" | "sent" | "collected" | "cancelled";
  readonly lines: readonly {
    readonly title: string;
    readonly options: { readonly [name: string]: string };
    readonly quantity: number;
    /** How many of them came back. */
    readonly returned: number;
    readonly note: string | null;
    /** What the buyer paid for all of them, after the discount. */
    readonly total: Money;
  }[];
  readonly discount: { readonly code: string; readonly amount: Money } | null;
  readonly delivery: Money;
  readonly total: Money;
  /** Where it goes, or `null` if the buyer collects it. */
  readonly address: Address | null;
  readonly buyer: { readonly name: string; readonly email: string };
  readonly accountId: string | null;
  readonly trackingUrl: string | null;
  readonly createdAt: Date;
}
export type LanguageArgs<S extends SiteDefinition, O = {}, L = Language<S>> =
  Several<S> extends true ? [options: O & { language: L }] : [options?: O];
export interface Shop<S extends SiteDefinition> {
  readonly products: {
    get(
      idOrSlug: { readonly slug: string } | string,
      ...options: LanguageArgs<S>
    ): Promise<Simplify<ProductBase & OnShopPage<S> & Read<ProductFields<S>, false>> | null>;
    list(
      ...options: LanguageArgs<
        S,
        {
          /** The `slug` of a category. */
          category?: string;
          search?: string;
          /** 25, unless you ask for another number up to 100. */
          limit?: number;
          cursor?: string | null;
        }
      >
    ): Promise<{
      readonly items: readonly Simplify<
        ProductBase & OnShopPage<S> & Read<ProductFields<S>, false>
      >[];
      readonly nextCursor: string | null;
    }>;
  };
  /** All of them, in the order of their titles, for a menu. */
  categories(...options: LanguageArgs<S>): Promise<readonly Category[]>;
  /** The visitor's cart. Every method returns the cart as it is now, in this language. */
  readonly cart: {
    get(...options: LanguageArgs<S>): Promise<Cart>;
    /** Adds to what is there. A `note` is the buyer's wish for this line, such as the words on a cake. */
    add(
      variantId: string,
      quantity?: number,
      ...options: LanguageArgs<S, { note?: string }>
    ): Promise<Cart>;
    /** Sets the number. 0 takes it out. */
    set(lineId: string, quantity: number, ...options: LanguageArgs<S>): Promise<Cart>;
    /** An unknown code sets `codeProblem`. An empty text removes the code. */
    applyCode(code: string, ...options: LanguageArgs<S>): Promise<Cart>;
  };
  /**
   * Holds the stock and returns the page where the buyer gives an address, chooses delivery and pays.
   * That page also tells them about anything that sold out or changed its price.
   */
  checkout(
    options: Simplify<
      {
        /** Gets `?order=<id>`. */
        returnTo: `/${string}`;
      } & (Several<S> extends true ? { language: Language<S> } : {})
    >,
  ): Promise<{ readonly url: string }>;
  readonly orders: {
    /** For a visitor it finds only their own. In src/handlers it finds any. */
    get(id: string): Promise<Order | null>;
    /** The orders of the visitor's account, newest first. */
    mine(): Promise<readonly Order[]>;
  };
}

export interface ProductQuery {
  readonly category?: string;
  readonly search?: string;
  readonly limit?: number;
  readonly cursor?: string | null;
  readonly language?: string;
}

export function shopClient(scope: Scope) {
  const { ask } = scope;
  const speaking = ({ language }: { readonly language?: string } = {}) => ({
    language: languageOf(scope, language),
  });
  return {
    products: {
      get: async (idOrSlug: { readonly slug: string } | string, options: ProductQuery = {}) =>
        ask<ValueObject | null>("shop.products.get", {
          by: idOrSlug instanceof Object ? { slug: idOrSlug.slug } : { id: idOrSlug },
          language: languageOf(scope, options.language),
        }),
      list: async ({
        category = null,
        search = null,
        limit = 25,
        cursor = null,
        language,
      }: Partial<{ [K in keyof ProductQuery]: ProductQuery[K] | null }> = {}) =>
        ask<ValueObject>("shop.products.list", {
          category,
          search,
          limit,
          cursor,
          language: languageOf(scope, language ?? undefined),
        }),
    },
    categories: async (options?: { language?: string }) =>
      ask<readonly Category[]>("shop.categories", speaking(options)),
    cart: {
      get: async (options?: { language?: string }) => ask<Cart>("shop.cart.get", speaking(options)),
      add: async (
        variantId: string,
        quantity = 1,
        { note = null, ...options }: { note?: string | null; language?: string } = {},
      ) => ask<Cart>("shop.cart.add", { ...speaking(options), variantId, quantity, note }),
      set: async (lineId: string, quantity: number, options?: { language?: string }) =>
        ask<Cart>("shop.cart.set", { ...speaking(options), lineId, quantity }),
      applyCode: async (code: string, options?: { language?: string }) =>
        ask<Cart>("shop.cart.applyCode", { ...speaking(options), code }),
    },
    checkout: async ({ returnTo, ...options }: { returnTo: string; language?: string }) =>
      ask<{ readonly url: string }>("shop.checkout", {
        ...speaking(options),
        returnTo,
        cameFrom: currentContext().page,
      }),
    orders: {
      get: async (id: string) => ask<Order | null>("shop.orders.get", { id }),
      mine: async () => ask<readonly Order[]>("shop.orders.mine", {}),
    },
  };
}
