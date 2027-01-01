import type { SearchFields, StudioPage } from "@repo/definition";
import type {
  EmailAnswer,
  Json,
  SiteEmailMessage,
  SiteInvoiceProvider,
} from "@repo/definition/wire";
import type { Collections, Fields, Currency } from "@repo/module/site";

import type { AddedModules } from "./added-module.ts";
import type { TaxProvider } from "./tax-provider.ts";

declare const parts: unique symbol;
declare const collects: unique symbol;
/** A feature by another author. Their package exports a function that makes one. */
export interface Extension<
  Methods,
  Events = {},
  Needs extends string = string,
  Grants extends string = string,
> {
  readonly [parts]?: {
    readonly methods: Methods;
    readonly events: Events;
    readonly grants: Grants;
  };
  readonly needs: readonly Needs[];
}

/** A service that sends the emails, by another author. */
export interface EmailProvider {
  /** Names of the keys that it needs. `pakshi secret set` stores their values. */
  readonly secrets: readonly string[];
  readonly send: (email: never, secrets: never) => Promise<EmailAnswer | void>;
}

/** A company that collects money, by another author. `C` is what it collects. */
export interface PaymentProvider<C extends Currency = Currency> {
  readonly [collects]?: C;
  readonly id: string;
}

/** Registers invoices and credit notes before buyers receive them. */
export interface InvoiceProvider {
  readonly about: SiteInvoiceProvider;
  readonly answer: (input: never) => Promise<Json>;
}

/** A company that takes parcels, by another author. */
export interface Courier {
  readonly id: string;
}

/** One text for every language, or one for each, as in `{ en: "News", fr: "Actualités" }`. */
export type MenuLabel = string | { readonly [language: string]: string };
type MenuLinkStart =
  | {
      /** A `single()` that has a path. It is left out until staff publish it. */
      page: string;
      /** Without it, the title of the page. */
      label?: MenuLabel;
    }
  | {
      /** An address of the site. With a language in it, write "/$language/news". */
      path: `/${string}`;
      label: MenuLabel;
    };
/** A menu that staff arrange. */
export interface Menu {
  /** What staff read, such as "Main menu". */
  label: string;
  /**
   * What is in it until staff change it for the first time, with at most two levels. They can go back
   * to this at any time.
   */
  default?: readonly (
    | (MenuLinkStart & { items?: readonly MenuLinkStart[] })
    | { label: MenuLabel; items: readonly MenuLinkStart[] }
  )[];
}

/**
 * The colours and the fonts of your stylesheet, for the pages that Pakshi serves. If a colour can't be
 * read on the background, Pakshi makes it darker or lighter.
 */
export interface Look {
  /** Buttons and links, as in "#b3261e". */
  accent?: `#${string}`;
  /** Behind everything. Without it, white, or almost black for visitors who prefer dark pages. With it and without `dark`, the pages look the same for everybody. */
  background?: `#${string}`;
  text?: `#${string}`;
  /** A font file in `public/`, as in "/fonts/inter.woff2", or names as in CSS, such as "Georgia, serif". */
  font?: string;
  /** Another one for headings. */
  headingFont?: string;
  /**
   * For visitors who prefer dark pages, if your stylesheet has dark colours too. `accent` and `text`
   * are those from above unless you give others. Your stylesheet also needs
   * `:root { color-scheme: light dark }`, or browsers put a colour of their own behind `<Account />`.
   */
  dark?: { background: `#${string}`; accent?: `#${string}`; text?: `#${string}` };
}

type StudioScreen = StudioPage | { readonly collection: string };
type StudioItem = StudioScreen | { readonly report: string } | { readonly page: string };

type StudioMenu = readonly (
  | StudioItem
  | { readonly group: string; readonly items: readonly StudioItem[] }
)[];

export interface SiteDefinition {
  /** Require Turnstile for public forms and email sign-in requests. Individual forms can opt out. */
  turnstile?: boolean;
  /** Answer before the Worker reads a visitor's cookies, or return undefined to continue. */
  beforeRequest?: (request: Request) => Response | undefined;
  name: string;
  /** Such as "Asia/Kolkata". Jobs, dates and `site.today()` follow it. */
  timeZone: string;
  /** Such as ["en-GB"] or ["en-MU", "fr", "mfe"]. The first is the main one, and sets how money looks. */
  languages: readonly [string, ...string[]];
  /** What the site stores. Make each one with content(), single(), records() or form(). */
  data: Collections;
  /** Public click labels, campaigns and custom event choices. Set identity to "consent" to offer cross-visit history. */
  analytics?: {
    /** Call setAnalyticsConsent only after asking whether to connect visits and accounts. */
    identity?: "consent";
    /** Public utm_campaign values to keep on a document view. */
    campaigns?: readonly string[];
    /** Public data-pakshi-target labels on buttons and links. */
    targets?: readonly string[];
    /** Each event lists its properties and their permitted values. */
    events?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  };
  /**
   * Adds `site.accounts` and `site.access`. If your app signs people in, write `accounts: {}`,
   * set `pages.signIn` and pass your session reader to `withPakshi(handlers, { visitor })`.
   */
  accounts?: (
    | {
        /**
         * "anyone" can make an account, or only people whom staff "invited". With
         * `{ domains: ["school.example"] }`, it's everybody with an email address there, and whom staff invite.
         * Take a domain out, and its people are signed out.
         */
        join: "anyone" | "invited" | { domains: readonly [string, ...string[]] };
        /** The default is ["email"], a code by email. */
        signInWith?: readonly ("email" | "google")[];
        /** Pakshi keeps a name and a phone number for each person. Name those that everybody has to give. */
        required?: readonly ("name" | "phone")[];
      }
    | { join?: never; signInWith?: never; required?: never }
  ) & {
    /** What else you keep about each account. The sign-in page asks for the required ones, unless they say `visitor: "read"` or `"hidden"`. Only your code and staff set those. Give one that opens doors, such as a role, `changeNeeds: "staff.edit"`, so that only owners set it in Studio. */
    fields?: Fields;
  };
  /** The site takes money. Adds `site.payments`. */
  payments?: {
    /** Who collects each currency, as in `{ INR: "razorpay", GBP: "stripe" }`. Another company needs a provider from `definePaymentProvider` in `@pakshi/module` or a package that uses it. */
    currencies: { readonly [C in Currency]?: "stripe" | "razorpay" | "mips" | PaymentProvider };
    /**
     * The field of `accounts` that says in which of them somebody gets prices, as in "paysIn". It is a
     * `field.select` whose options are currencies. Whoever is signed in and has one there gets every
     * price of a page in it, whatever `currency` the read asks for.
     */
    currencyFrom?: string;
    /** Register every invoice and credit note with the authority connected by defineInvoiceProvider in @pakshi/module. */
    invoiceProvider?: InvoiceProvider;
    /** Every amount of `site.payments` includes it, and each of these payments gets an invoice. Staff write the legal name and the tax number in Studio, so neither stands here. The shop doesn't use it: staff say in Studio where it collects tax. */
    tax?: { name: string; percent: number };
  };
  /** A catalogue with stock, a cart, discounts, delivery and orders. Adds `site.shop`. Needs `payments`. */
  shop?: {
    /** Countries, such as ["GB", "IE"]. Staff set the prices of delivery in Studio. */
    deliverTo: readonly string[];
    /** Enable order-linked return requests on the private order page and through shop.orders. */
    returns?: {
      reasons: readonly string[];
      /** Calendar days in the site's time zone after delivery, or dispatch while delivery is unconfirmed. */
      days: number;
      /** Send the instructions immediately. Otherwise staff review each request. */
      automatic?: boolean;
      deliveredOnly?: boolean;
      excludedSkus?: readonly string[];
      shipping: readonly {
        name: string;
        instructions: string;
        /** Minor units of the order currency to withhold once across refunds for this request. */
        deduction?: number;
      }[];
    };
    /** The page that shows one product, as in "/products/$slug". It gives products `url` and `seo`, a place in the sitemap, and old addresses that lead to new ones. */
    path?: `/${string}`;
    /** Details of your own on every product, such as the care instructions. */
    fields?: Fields;
    /**
     * Companies with which staff book parcels in Studio, as in `[shippo()]` from "pakshi/couriers". Another
     * one comes from `defineCourier` in `@pakshi/module`. Without any, staff type the number of a parcel.
     */
    couriers?: readonly Courier[];
    /** Calculators made with defineTaxProvider in @pakshi/module. Choose one per destination country with taxes.setProvider. */
    taxProviders?: readonly TaxProvider[];
  };
  /**
   * Choose which published fields to index, as in `{ talks: { title: "both", transcript: "fullText" } }`.
   * Only fullText keeps a field local. Private fields require fullText and the reader's access.
   */
  search?: { readonly [collection: string]: SearchFields };
  /**
   * Menus that staff arrange in Studio, as in `{ main: { label: "Main menu" } }`. Adds `site.menus`.
   */
  menus?: { readonly [name: string]: Menu };
  /**
   * Extra public paths for the sitemap, as in ["/$language/visit/open-day"]. Pakshi already lists
   * published entries and pages without parameters other than $language. A page that redirects a
   * guest or says noindex stays out.
   */
  sitemap?: readonly `/${string}`[];
  /** How Studio looks to the staff of this business. */
  studio?: {
    /** What you call its pages, as in `{ people: "Students", payments: "Fees" }`. A collection has a `label` of its own. */
    names?: { readonly [P in StudioPage]?: string };
    /**
     * Its menu, in your order, as in
     * `["people", { collection: "lessons" }, { group: "Website", items: [{ collection: "news" }, "media"] }]`.
     * A file src/studio/door.tsx adds { page: "door" }. A module adds { page: "clinic-visits/today" }.
     * Home stands first, and Settings last. What isn't in it is still found with Find.
     */
    menu?: StudioMenu;
    /**
     * Open your page at a built-in screen or collection list, as in
     * `[{ screen: "orders", page: "kitchen" }, { screen: { collection: "candidates" }, page: "pipeline" }]`.
     * Name the original screen in the menu. Staff who lack access to your page keep the original.
     * Links to filtered lists and individual records still open in Studio.
     */
    replace?: readonly { readonly screen: StudioScreen; readonly page: string }[];
    /**
     * Choose where a role starts and what appears in its menu, as in
     * `{ tutor: { opensOn: { page: "register" } }, packer: { opensOn: "orders", menu: ["orders", "stock"] } }`.
     * A role keeps the site menu unless you supply one. It starts on Home if it has no first page
     * or cannot open it. A packer starts on the orders without a choice here. Write `packer: {}` for
     * Home. Neither choice changes permissions.
     */
    byRole?: { readonly [role: string]: { opensOn?: StudioItem; menu?: StudioMenu } };
  };
  /**
   * Pakshi serves pages for signing in (/pakshi/sign-in), the visitor's payments and details
   * (/pakshi/account), paying, and the address and delivery of an order. To use a page of your own,
   * give its path here and show the component on it: `<SignIn />`, `<Account />` or `<Payment />`.
   * With or without pages of your own, `look` gives them the colours and the font of your site.
   */
  pages?: {
    /** Without it, these pages are white with black buttons, in the font of the visitor's device. */
    look?: Look;
    signIn?: `/${string}`;
    /**
     * Where people start who sign in without coming from a page of the site, as in "/desk": from the
     * link in an invitation, for example. Everybody else goes back to the page that they were on.
     * Without it, it's "/".
     */
    afterSignIn?: `/${string}`;
    account?: `/${string}`;
    payment?: `/${string}`;
    /**
     * Where `site.shop.checkout.start` leads. The page shows what `site.shop.checkout.open` gives, and
     * `npx pakshi add checkout` copies a finished one. Without it, Pakshi has a page for that.
     */
    checkout?: `/${string}`;
    /**
     * Where buyers come after they have paid, and where every email about their order leads. It gets
     * `?order=<link>`, for `site.shop.orders.get({ link })`. Whoever has that address sees the order, so
     * it is kept from search engines and from other sites. Without it, Pakshi has a page for that.
     */
    order?: `/${string}`;
  };
  /** The site sends emails. Adds `site.system.email`. Pakshi sign-in and `payments` need it, for sign-in codes and receipts. */
  email?: {
    /** The address that they come from, as in "hello@millstreet.example" or "Mill Street <hello@millstreet.example>". */
    from: string;
    /** Another service than Cloudflare, from `defineEmailProvider` in `@pakshi/module` or a package that uses it. */
    provider?: EmailProvider;
    /** Days to keep private copies of ordinary email. Defaults to 31. Set to 0 to disable copies. */
    archiveDays?: number;
    /** Give each transactional message a stable name, such as "booking.confirmed". */
    messages?: Readonly<Record<string, SiteEmailMessage>>;
  };
  /**
   * What staff may do beyond Pakshi's own permissions, each with the sentence that an owner reads when
   * they compose a role, as in `{ "results.read": "See the results of clients" }`.
   * Installed modules own names with a hyphen.
   */
  permissions?: { readonly [name: string]: string };
  /**
   * Roles of your own to start with, beside those of Pakshi, as in
   * `{ teacher: { label: "Teacher", can: ["lessons.edit"] } }`. An owner changes them in Studio.
   */
  roles?: { readonly [name: string]: { readonly label: string; readonly can: readonly string[] } };
  /**
   * Events of your own, with what each one carries, as in
   * `{ "workshop.confirmed": { requestId: field.text() } }`. `site.emit` sends one, and `site.on` hears it.
   */
  events?: { readonly [name: string]: Fields };
  /**
   * Other services that hear about what happens here, as in
   * `{ crm: { secret: "CRM_KEY", events: ["payment.paid"] } }`. `secret` is a name from `secrets`, and
   * signs what is sent as Standard Webhooks says. Write its value as that asks: `whsec_`, and then 24
   * to 64 random bytes in Base64. Without `whsec_` the libraries of the standard read it as another
   * key than Pakshi, and the service refuses every message. While you change it, name two. An owner
   * says in Studio where the service is. Adds `site.system.webhooks`.
   */
  webhooks?: {
    readonly [name: string]: {
      readonly secret: string | readonly string[];
      readonly events?: readonly string[];
    };
  };
  /** Names of keys for other services, such as ["SMS_KEY"]. `pakshi secret set SMS_KEY` stores the value. */
  secrets?: readonly string[];
  /**
   * Modules by other authors, which work beside the data in the Runtime. The site asks them at
   * `site.modules.<name>`.
   */
  modules?: AddedModules;
  /** Features by other authors, which are a part of the site's own code. */
  extensions?: { readonly [name: string]: Extension<unknown, unknown> };
}

export type Language<S extends SiteDefinition> = S["languages"][number];
