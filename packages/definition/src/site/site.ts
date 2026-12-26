import type { Fields, May } from "../fields/fields.ts";
import type { SiteTexts } from "../texts/said.ts";
import type { SitePaymentProvider } from "../wire/payment-provider.ts";
import type { Json } from "../wire/wire.ts";
import type { Needs, Permission } from "./permissions.ts";

export interface CapacityRule {
  /** What the site calls it, in `left("bus")` and in a refusal. */
  readonly name?: string;
  /** A number, or one reference and the number field there. */
  readonly max: number | { readonly [reference: string]: string };
  readonly per?: readonly string[];
  readonly during?: readonly [from: string, until: string];
  readonly counts?: string;
  /** Which ones take a place. Without it, every one does. */
  readonly where?: Where;
}

/** A filter as the site wrote it, with its dates and amounts in wire form. */
export type Where = { readonly [field: string]: Json };

export interface CollectionDefinition {
  readonly made: "content" | "single" | "records" | "form";
  readonly fields: Fields;
  readonly label?: string;
  readonly path?: string;
  readonly showIf?: { readonly [field: string]: Where };
  readonly capacity?: readonly CapacityRule[];
  readonly unique?: readonly (readonly string[])[];
  readonly indexes?: readonly (readonly string[])[];
  readonly owned?: boolean;
  /**
   * For one with `owned`, what happens when the account is deleted. "delete": the records go.
   * "keep": they stay without an owner. "refuse": the account stays while it has one.
   * "refuseIfUsed": the records go, and the account stays only while something still needs one.
   */
  readonly whenAccountDeleted?: "delete" | "keep" | "refuse" | "refuseIfUsed";
  readonly staff?: May;
  /** Which records staff still have to do something with. */
  readonly todo?: Where;
  /** How long a record is kept after it was made, as in "1 year". Then it is deleted for good. */
  readonly retain?: string;
  readonly staffQuestions?: boolean;
  /** "staff", or the addresses that hear about each new entry of a form. */
  readonly notify?: "staff" | readonly string[];
}

/**
 * What the site's code does when something happens. The site runs it, and only its name is here. An
 * extension's own handlers are in the same lists, with its id and a slash before the name.
 */
export interface Handlers {
  /** Such as "payment.paid". */
  readonly events: readonly string[];
  readonly jobs: readonly { readonly name: string; readonly cron: string }[];
  readonly actions: readonly {
    readonly collection: string;
    readonly name: string;
    readonly label: string;
    readonly confirm?: string;
    readonly when?: Where;
    /** What staff need on top of seeing the record with the button. */
    readonly needs: Needs;
    readonly input: Fields;
  }[];
  readonly reports: readonly {
    readonly name: string;
    readonly label: string;
    readonly help?: string;
    /** Who sees it. */
    readonly needs: Needs;
    readonly columns: Fields;
  }[];
  readonly workflows: readonly { readonly name: string; readonly input: Fields }[];
}

/** Each is there if the stylesheet has its name. */
export interface SiteLook {
  /** Colours are as in "#1d4ed8". */
  readonly background?: string;
  readonly foreground?: string;
  readonly muted?: string;
  readonly mutedForeground?: string;
  readonly primary?: string;
  readonly primaryForeground?: string;
  readonly border?: string;
  /** Such as "8px". */
  readonly radius?: string;
  /** Names as CSS has them. */
  readonly font?: string;
  readonly headingFont?: string;
}

/** Everything that Pakshi needs to know about a site, as data. A release is one of these. */
export interface SiteDefinition {
  /** `siteFormat` of the version of Pakshi that built it. */
  readonly format: number;
  readonly name: string;
  readonly timeZone: string;
  readonly languages: readonly [string, ...string[]];
  /** The site's own collections by name, and those of an extension as `<extension's id>/<name>`. */
  readonly collections: { readonly [name: string]: CollectionDefinition };
  readonly email?: {
    readonly from: string;
    /** "site" when the site brings a provider, which runs there as `provider:email.send`. */
    readonly provider?: "site";
  };
  readonly accounts?: {
    readonly join: "anyone" | "invited";
    readonly signInWith: readonly ("email" | "google")[];
    readonly fields: Fields;
  };
  readonly payments?: {
    /** Who collects each currency, by a name in `paymentCompanies` or in `providers`. */
    readonly currencies: { readonly [currency: string]: string };
    /** Those by other authors. Each runs in the site, as `provider:payments.<name>`. */
    readonly providers?: { readonly [name: string]: SitePaymentProvider };
    readonly tax?: { readonly name: string; readonly percent: number; readonly number: string };
  };
  readonly shop?: {
    readonly deliverTo: readonly string[];
    readonly path?: string;
    readonly fields: Fields;
  };
  readonly search?: { readonly [collection: string]: readonly string[] };
  readonly pages: {
    readonly signIn?: string;
    /** Where somebody starts who signs in without coming from a page of the site. */
    readonly afterSignIn?: string;
    readonly account?: string;
    readonly payment?: string;
    readonly checkout?: string;
    /** Of these pages, so that they look like the rest of the site. */
    readonly look?: {
      /** As in "#1d4ed8". */
      readonly accent?: string;
      readonly background?: string;
      readonly text?: string;
      /** The path of a file on the site, or names as CSS has them. */
      readonly font?: string;
      readonly headingFont?: string;
      /** For visitors who prefer dark pages. */
      readonly dark?: {
        readonly background: string;
        readonly accent?: string;
        readonly text?: string;
      };
    };
  };
  /**
   * What the site's stylesheet says about its colours, letters and corners, in values that a mail
   * program knows. The build reads them.
   */
  readonly look?: SiteLook;
  readonly secrets: readonly string[];
  /** The site's own sentences in place of Pakshi's, from `src/texts`. The build puts them here. */
  readonly texts?: SiteTexts;
  /** What staff may do beyond Pakshi's own permissions, each with the sentence that an owner reads. */
  readonly permissions?: { readonly [name: string]: string };
  /** The site's own roles to start with. An owner changes them in Studio. */
  readonly roles?: {
    readonly [name: string]: { readonly label: string; readonly can: readonly Permission[] };
  };
  /** What extensions tell the site, under the name that it listens to, such as "seats.sold". */
  readonly extensionEvents?: {
    readonly [event: string]: { readonly extension: string; readonly fields: Fields };
  };
  readonly handlers: Handlers;
}
