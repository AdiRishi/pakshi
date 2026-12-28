import { isSameEverywhere } from "../fields/translated.ts";
import type { Permission, StarterRole } from "./permissions.ts";
import type { CollectionDefinition, SiteDefinition } from "./site.ts";

/** The pages of Studio that aren't about one collection. Home and Settings have their place. */
export const studioPages = [
  "orders",
  "products",
  "categories",
  "stock",
  "priceLists",
  "promotions",
  "people",
  "payments",
  "content",
  "media",
  "menus",
  "translations",
  "oldAddresses",
  "visits",
] as const;
export type StudioPage = (typeof studioPages)[number];

/** What a page is about, and what somebody needs to open it. `null` is any of what it is about. */
const about = {
  orders: ["shop", "orders.read"],
  products: ["shop", "products.read"],
  categories: ["shop", "products.read"],
  stock: ["shop", "stock.edit"],
  priceLists: ["shop", "prices.edit"],
  promotions: ["shop", "prices.edit"],
  people: ["accounts or shop", "people.read"],
  payments: ["payments", "payments.read"],
  content: ["content", null],
  media: ["content", null],
  menus: ["menus", "website.read"],
  translations: ["content in several languages", "website.read"],
  oldAddresses: ["content with a path", null],
  visits: ["website", null],
} as const satisfies {
  readonly [P in StudioPage]: readonly [keyof typeof has, Permission | null];
};

/** A site, as far as somebody sees it. */
interface Seen {
  readonly accounts?: object | null | undefined;
  readonly payments?: object | boolean | undefined;
  readonly shop?: object | null | undefined;
  readonly menus?: object | undefined;
  readonly languages: readonly string[];
  readonly collections: readonly (Pick<CollectionDefinition, "made" | "fields"> & {
    readonly path?: string | null;
  })[];
}

const isContent = ({ made }: Seen["collections"][number]) =>
  made === "content" || made === "single";
const has = {
  website: () => true,
  shop: ({ shop }: Seen) => Boolean(shop),
  // Whoever buys is a person too, also where nobody signs in.
  "accounts or shop": ({ accounts, shop }: Seen) => Boolean(accounts) || Boolean(shop),
  payments: ({ payments }: Seen) => Boolean(payments),
  menus: ({ menus = {} }: Seen) => Object.keys(menus).length > 0,
  "content in several languages": ({ languages, collections }: Seen) =>
    languages.length > 1 && collections.some((one) => isContent(one) && !isSameEverywhere(one)),
  content: ({ collections }: Seen) => collections.some(isContent),
  // Only a page with an address can be somewhere else than before.
  "content with a path": ({ collections }: Seen) =>
    collections.some((one) => isContent(one) && Boolean(one.path)),
};

/** What a site lacks that the page is about, or `undefined` if it has it. */
export function missingFor(page: StudioPage, site: Seen) {
  const [part] = about[page];
  return has[part](site) ? undefined : part;
}

/** Whether a page is there for somebody. `site` has only the collections that they see. */
export function opensPage(page: StudioPage, site: Seen, may: (needs: Permission) => boolean) {
  const [, needs] = about[page];
  return missingFor(page, site) === undefined && (needs === null || may(needs));
}

/**
 * The site's choices before applying the permissions of the person or role. Pakshi's own packer starts
 * on the orders, unless the site says anything about that role.
 */
export function navigationFor(studio: SiteDefinition["studio"], role: string | undefined) {
  const own = role === undefined ? undefined : studio?.byRole?.[role];
  const usual = role === ("packer" satisfies StarterRole) ? "orders" : null;
  return {
    menu: own?.menu ?? studio?.menu ?? null,
    opensOn: own ? (own.opensOn ?? null) : usual,
  };
}
