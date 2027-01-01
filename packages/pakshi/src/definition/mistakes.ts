import type { OwnName, searchableKinds, SearchFields, StarterRole } from "@repo/definition";
import type { FirstWordOfPakshi } from "@repo/definition/check";
import type { Places } from "@repo/definition/texts";
import type { EmailDefaults, SiteEmailMessage } from "@repo/definition/wire";
import type {
  Collection,
  Collections,
  Problem,
  ReferenceField,
  Rule,
  ShopProducts,
  Simplify,
  Taken,
  WrittenText,
} from "@repo/module/site";

import type { Account } from "../features/accounts.ts";
import type { ProductBase } from "../features/shop.ts";
import type { EventsOf } from "../handlers/events.ts";
import type { PermissionCheck, RoleCheck, StudioCollection } from "./permissions.ts";
import type { Extension, PaymentProvider, SiteDefinition } from "./site-definition.ts";

/*
 * What is wrong with a definition across its parts. `content()`, `records()` and `single()` check each
 * field by itself. Everything here answers at the key that is wrong, with one sentence that the
 * compiler prints first, and leaves every other key as it was written.
 */

type BadReference<D, F, HasShop> = {
  [K in keyof F]: F[K] extends ReferenceField<infer To>
    ? To extends keyof D
      ? never
      : PointsNowhere<K, To, HasShop>
    : never;
}[keyof F];
/** `never` for a product, if the site sells some. */
type PointsNowhere<K, To extends string, HasShop> = To extends ShopProducts
  ? HasShop extends true
    ? never
    : `${K & string} points at a product. Add shop to the site, or needs: ["shop"] to the extension.`
  : `${K & string} points at "${To}", and data has no collection of that name.`;
/** `max` names a required number in the collection that the reference points at. */
type BadMax<D, F, Q> = Q extends readonly (infer One)[]
  ? BadMax<D, F, One>
  : Q extends { max: infer X extends object }
    ? {
        [K in keyof X]: K extends keyof F
          ? F[K] extends ReferenceField<infer To extends keyof D & string>
            ? D[To] extends Collection
              ? X[K] extends keyof D[To]["fields"]
                ? D[To]["fields"][X[K]] extends { kind: "number"; optional: false; whole: true }
                  ? never
                  : `The capacity counts "${X[K] & string}" in "${To}", which isn't a required whole number.`
                : `The capacity counts "${X[K] & string}", and "${To}" has no such field.`
              : never
            : never
          : never;
      }[keyof X]
    : never;
/** A default that is written by language has a text for each one. */
type BadDefault<F, L extends string> = {
  [K in keyof F]: F[K] extends { kind: "text" | "richText"; startsAs: infer D }
    ? [D] extends [never]
      ? never
      : D extends string | WrittenText
        ? never
        : [Exclude<L, keyof D>] extends [never]
          ? never
          : `The default of ${K & string} has no text for ${Exclude<L, keyof D>}. Add it.`
    : never;
}[keyof F];
/** A field that holds the ID of an account, in a site where nobody can have one. */
type NamesPerson<F> = {
  [K in keyof F]: F[K] extends { kind: "account" }
    ? `${K & string} names a person with an account. Add accounts to the site, or needs: ["accounts"] to the extension.`
    : never;
}[keyof F];
/** Without the fields that can't exist, which their builder has reported already. */
type Possible<F> = { [K in keyof F as [F[K]] extends [never] ? never : K]: F[K] };
type BadScope<D, C, F, Extension> = C extends { staffScope: infer K extends keyof F }
  ? Extension extends true
    ? "Only the site can declare staffScope."
    : F[K] extends ReferenceField<infer To>
      ? To extends keyof D
        ? D[To] extends { made: "records"; owned: false; moderated: false; staff: "edit" | "read" }
          ? D[To] extends { staffScope: string }
            ? `The staff directory "${To}" cannot have its own staffScope.`
            : never
          : `Use unmoderated, staff-visible records without an owner for the staff directory "${To}".`
        : `staffScope must point to records in data. "${To}" is not a directory.`
      : never
  : never;

type Across<D, C, HasAccounts, L extends string, HasEmail, HasShop, Messages, Extension> =
  C extends Collection<Collection["made"], infer F, readonly Rule[], infer O, infer Q>
    ? | BadReference<D, Possible<F>, HasShop>
      | BadScope<D, C, F, Extension>
      | BadMax<D, F, Q>
      | BadDefault<Possible<F>, L>
      | (O extends true
          ? HasAccounts extends true
            ? never
            : 'owned needs accounts. Add accounts to the site, or needs: ["accounts"] to the extension.'
          : never)
      | (HasAccounts extends true ? never : NamesPerson<Possible<F>>)
      | (C extends { reply: infer Name extends string }
          ? Name extends Messages
            ? never
            : `The reply "${Name}" needs a message with that name and no total or action in email.messages.`
          : never)
      | (C extends { notifies: true }
          ? HasEmail extends true
            ? never
            : 'notify sends an email. Add email: { from: "hello@your-domain.example" } to defineSite.'
          : never)
    : never;
/** What must hold for the collections of a site or an extension, which doesn't know the languages. */
export type DataCheck<
  D,
  HasAccounts,
  L extends string = never,
  HasEmail = true,
  HasShop = false,
  Messages = string,
  Extension = false,
> = {
  readonly [N in keyof D]: [
    Across<D, D[N], HasAccounts, L, HasEmail, HasShop, Messages, Extension>,
  ] extends [never]
    ? D[N]
    : Problem<Across<D, D[N], HasAccounts, L, HasEmail, HasShop, Messages, Extension>>;
};

/** The fields of something that isn't a collection, such as what staff fill in before a button runs. */
export type FieldsBeside<D, F> = {
  readonly [K in keyof F]: F[K] extends ReferenceField<infer To>
    ? To extends keyof D
      ? K extends `${string}Id` | `${string}Ids`
        ? F[K]
        : Problem<`Call this field ${K & string}Id. It holds an ID, and include adds ${K & string}.`>
      : Problem<`${K & string} points at "${To}", and data has no collection of that name.`>
    : F[K];
};
type TakenFields<F, Names> = {
  readonly [K in keyof F]: K extends Names ? Problem<Taken<Pick<F, K>, Names>> : F[K];
};
type AccountFields<
  S,
  F,
  Reserved = keyof Account | (S extends { accounts: { join: unknown } } ? never : "userId"),
> = {
  readonly [K in keyof F]: K extends Reserved
    ? Problem<Taken<Pick<F, K>, Reserved>>
    : F[K] extends { staff: "read" | "hidden" }
      ? Problem<`Staff change what the site keeps about a person. Remove staff from ${K & string}. To leave a field to some of them, use changeNeeds.`>
      : S extends { accounts: { join: "invited" } }
        ? F[K]
        : F[K] extends { visitor: "read" | "hidden"; optional: false; hasDefault: false }
          ? Problem<`A new account has no ${K & string} yet, and visitors can't set it. Give it a default or optional: true.`>
          : F[K];
};
type SingleWithPath = Collection<"single"> & { readonly hasPage: true };
type Searchable<F> = {
  readonly [
    K in keyof F as F[K] extends { kind: (typeof searchableKinds)[number] } ? K : never
  ]?: F[K] extends { private: true } ? "fullText" : SearchFields[string];
};
export type SearchMap<D> = {
  readonly [
    N in keyof D as D[N] extends Collection<"content"> | SingleWithPath ? N : never
  ]?: D[N] extends { fields: infer F } ? Searchable<F> : never;
};
type SearchProblems<D, X> = {
  readonly [N in keyof X]: N extends keyof SearchMap<D>
    ? keyof X[N] extends never
      ? Problem<"Name the fields to look in.">
      : {
          readonly [K in keyof X[N]]: K extends keyof NonNullable<SearchMap<D>[N]>
            ? NonNullable<SearchMap<D>[N]>[K]
            : Problem<`Choose a field with words in "${N & string}".`>;
        }
    : Problem<`Search needs content() or a single() with a path. Check "${N & string}" in data.`>;
};
type PageNames<D> = {
  [N in keyof D]: D[N] extends SingleWithPath ? N : never;
}[keyof D];
/** Pages that a menu begins with exist, and their labels are there in every language. */
type MenuProblems<D, L extends string, M> = {
  readonly [N in keyof M]: {
    readonly [O in keyof M[N]]: O extends "default"
      ? EntryProblems<D, L, M[N][O]>
      : O extends "label"
        ? M[N][O]
        : Problem<`A menu has no option "${O & string}".`>;
  };
};
type EntryProblems<D, L extends string, Entries, IsBelow extends boolean = false> = {
  readonly [I in keyof Entries]: {
    readonly [K in keyof Entries[I]]: K extends "page"
      ? Entries[I][K] extends PageNames<D>
        ? Entries[I][K]
        : Problem<`There is no page "${Entries[I][K] & string}". Name a single() that has a path.`>
      : K extends "label"
        ? Entries[I][K] extends string
          ? Entries[I][K]
          : [Exclude<L, keyof Entries[I][K]>] extends [never]
            ? [Exclude<keyof Entries[I][K], L>] extends [never]
              ? Entries[I][K]
              : Problem<`This label has a text for ${Exclude<keyof Entries[I][K], L> & string}, which isn't in languages.`>
            : Problem<`This label has no text for ${Exclude<L, keyof Entries[I][K]>}. Add it.`>
        : K extends "items"
          ? IsBelow extends true
            ? Problem<"A menu has two levels. Move these up.">
            : EntryProblems<D, L, Entries[I][K], true>
          : Entries[I][K];
  };
};
/** The collections of an extension are there too, under its ID, and only the Runtime knows those. */
type StudioProblems<Site extends SiteDefinition, S> = {
  readonly [O in keyof S]: O extends "menu"
    ? StudioItems<Site["data"], S[O]>
    : O extends "replace"
      ? StudioReplacements<Site["data"], S[O]>
      : O extends "byRole"
        ? {
            readonly [R in keyof S[O]]: R extends "owner" | StarterRole | keyof Site["roles"]
              ? RoleNavigation<Site["data"], S[O][R]>
              : Problem<`There is no role "${R & string}" on this site.`>;
          }
        : O extends "names"
          ? S[O]
          : Problem<`studio has no option "${O & string}". It has names, menu, replace and byRole.`>;
};
type StudioReplacements<D, Entries> = {
  readonly [I in keyof Entries]: {
    readonly [K in keyof Entries[I]]: K extends "screen"
      ? StudioDestination<D, Entries[I][K]>
      : Entries[I][K];
  };
};
type RoleNavigation<D, Options> = {
  readonly [O in keyof Options]: O extends "menu"
    ? StudioItems<D, Options[O]>
    : O extends "opensOn"
      ? StudioDestination<D, Options[O]>
      : Problem<`Choose opensOn or menu instead of "${O & string}".`>;
};
type StudioDestination<D, Item> = Item extends { readonly collection: infer N }
  ? N extends StudioCollection<D> | `${string}/${string}`
    ? Item
    : N extends keyof D
      ? Problem<`"${N & string}" is hidden from staff. Leave it out of Studio navigation.`>
      : Problem<`There is no collection "${N & string}" in data.`>
  : Item;
type StudioItems<D, Items> = {
  readonly [I in keyof Items]: Items[I] extends { readonly items: infer Inside }
    ? { readonly [K in keyof Items[I]]: K extends "items" ? StudioItems<D, Inside> : Items[I][K] }
    : StudioDestination<D, Items[I]>;
};
type Currencies<P> = {
  readonly [C in keyof P]: P[C] extends PaymentProvider<infer Collected>
    ? C extends Collected
      ? P[C]
      : Problem<`This provider doesn't collect ${C & string}.`>
    : P[C];
};
type Extensions<S, X> = {
  readonly [K in keyof X]: X[K] extends Extension<unknown, unknown, infer N>
    ? [Exclude<N, keyof S>] extends [never]
      ? X[K]
      : Problem<`${K & string} needs ${Exclude<N, keyof S>}. Add it to defineSite.`>
    : X[K];
};
/** The options of one part, each as it was written or with what is wrong with it. */
type Options<S, K extends keyof S & keyof SiteDefinition> = {
  readonly [O in keyof S[K]]: O extends keyof NonNullable<SiteDefinition[K]>
    ? Option<S, K, O, S[K][O]>
    : Problem<`${K} has no option "${O & string}".`>;
};
type Option<S, K, O, Written> = [K, O] extends ["accounts", "fields"]
  ? AccountFields<S, Written>
  : [K, O] extends ["shop", "fields"]
    ? TakenFields<Written, keyof ProductBase | Exclude<OwnName<"content", true>, "language">>
    : [K, O] extends ["payments", "currencies"]
      ? Currencies<Written>
      : [K, O] extends ["payments", "currencyFrom"]
        ? CurrencyField<S extends { accounts: { fields: infer F } } ? F : {}, Written>
        : [K, O] extends ["email", "messages"]
          ? { readonly [Name in keyof Written]: CheckedEmail<Written[Name]> }
          : Written;

type Tokens<Copy> = Copy extends EmailDefaults ? Places<Extract<Copy[keyof Copy], string>> : never;
type UsedIn<Copy> = Copy extends EmailDefaults ? Tokens<Copy> | keyof Copy["facts"] : never;
type ReplyNames<M> = {
  [Name in keyof M]: M[Name] extends { action: object }
    ? never
    : M[Name] extends { layout: readonly (infer Part)[] }
      ? Extract<Part, { table: unknown }> extends never
        ? Name
        : never
      : Name;
}[keyof M];

type Buttons<Layout> = Layout extends readonly [infer Part, ...infer Rest]
  ? Part extends "button"
    ? "button" extends Rest[number]
      ? "many"
      : "one"
    : Buttons<Rest>
  : "none";

type BadLabel<Label> = Label extends ` ${infer Rest}`
  ? BadLabel<Rest>
  : Label extends
        | ""
        | `${string}${"{" | "}" | "\n" | "\r" | "\t"}${string}`
        | `${string}<${string}>${string}`
    ? true
    : false;

type CheckedAction<M extends SiteEmailMessage> = M extends { action: { labels: infer Labels } }
  ? Buttons<M["layout"]> extends "one"
    ? [keyof Labels, keyof M["defaults"]] extends [keyof M["defaults"], keyof Labels]
      ? true extends BadLabel<Labels[keyof Labels]>
        ? Problem<"Use plain button labels without placeholders.">
        : M
      : Problem<"Give the button a label for each translation of this message.">
    : Problem<'Place "button" once in the layout of this message.'>
  : Buttons<M["layout"]> extends "none"
    ? M
    : Problem<'Declare an action for the "button" in this layout.'>;

type Repeated<Keys> = Keys extends readonly [infer Key, ...infer Rest]
  ? Key extends Rest[number]
    ? Key
    : Repeated<Rest>
  : never;

type RequiredIn<M extends SiteEmailMessage> =
  | Extract<NonNullable<M["layout"]>[number], { total: string }>["total"]
  | Tokens<M["defaults"][keyof M["defaults"]]>;

type CheckedRows<M extends SiteEmailMessage> = M extends { optional: readonly string[] }
  ? [Repeated<M["optional"]>] extends [never]
    ? Extract<M["optional"][number], RequiredIn<M>> extends never
      ? CheckedAction<M>
      : Problem<"Totals and placeholders need required values.">
    : Problem<"List each optional fact once.">
  : CheckedAction<M>;

type CheckedEmail<M> = M extends SiteEmailMessage
  ? Exclude<UsedIn<M["defaults"][keyof M["defaults"]]>, keyof M["example"]> extends infer Unknown
    ? [Unknown] extends [never]
      ? M extends SiteEmailMessage<keyof M["defaults"][keyof M["defaults"]]["facts"] & string>
        ? CheckedRows<M>
        : Problem<"Use only facts declared in every translation in layout and optional.">
      : Problem<`This email uses "${Unknown & string}". Declare it in example.`>
    : never
  : M;

type CurrencyField<F, Name> = Name extends keyof F
  ? F[Name] extends { kind: "select" }
    ? Name
    : Problem<`${Name & string} has to be a field.select, whose options are currencies of the site.`>
  : Problem<`accounts has no field "${Name & string}". Add it to fields, as in field.select({ options: ["GBP", "EUR"], optional: true }).`>;
type LanguagesOf<S> = S extends { languages: readonly (infer L extends string)[] } ? L : never;
/** Why a part can't work without another one. `never` if it can. */
type Needing<S, K> = K extends "accounts"
  ? S extends { accounts: { join: unknown } }
    ? S extends { email: object }
      ? never
      : 'accounts needs email, for sign-in codes. Add email: { from: "hello@your-domain.example" } to defineSite.'
    : S extends { pages: { signIn: string } }
      ? never
      : "Set pages.signIn to the sign-in page of your app and pass visitor to withPakshi, or set accounts.join for Pakshi sign-in."
  : K extends "payments"
    ? S extends { email: object }
      ? never
      : 'payments needs email, for receipts. Add email: { from: "hello@your-domain.example" } to defineSite.'
    : K extends "shop"
      ? S extends { payments: object }
        ? never
        : 'shop needs payments. Add payments: { currencies: { GBP: "stripe" } } to defineSite.'
      : never;
type Part<S, K extends keyof S & keyof SiteDefinition> = K extends "data"
  ? DataCheck<
      S[K],
      S extends { accounts: object } ? true : false,
      LanguagesOf<S>,
      S extends { email: object } ? true : false,
      S extends { shop: object } ? true : false,
      S extends { email: { messages: infer M } } ? ReplyNames<M> : never
    >
  : K extends "accounts" | "payments" | "shop" | "pages" | "email"
    ? Options<S, K>
    : K extends "search"
      ? SearchProblems<S extends { data: infer D } ? D : {}, S[K]>
      : K extends "menus"
        ? MenuProblems<S extends { data: infer D } ? D : {}, LanguagesOf<S>, S[K]>
        : K extends "studio"
          ? StudioProblems<Whole<S>, S[K]>
          : K extends "extensions"
            ? Extensions<S, S[K]>
            : K extends "roles"
              ? RoleCheck<Whole<S>, S[K]>
              : K extends "events"
                ? OwnEvents<S[K]>
                : K extends "webhooks"
                  ? Webhooks<Whole<S>, S[K]>
                  : K extends "permissions"
                    ? PermissionCheck<S[K]>
                    : S[K];
type HeardEvents<S extends SiteDefinition, E> = {
  readonly [I in keyof E]: E[I] extends keyof EventsOf<S>
    ? E[I]
    : Problem<`There is no event "${E[I] & string}" in this site.`>;
};
type SecretsIn<Names> = Names extends readonly (infer One extends string)[]
  ? One
  : Names extends string
    ? Names
    : never;
type Webhooks<S extends SiteDefinition, W> = {
  readonly [K in keyof W]: {
    readonly [O in keyof W[K]]: O extends "secret"
      ? Exclude<SecretsIn<W[K][O]>, SecretsIn<S["secrets"]>> extends never
        ? W[K][O]
        : Problem<`Add "${Exclude<SecretsIn<W[K][O]>, SecretsIn<S["secrets"]>>}" to secrets of defineSite.`>
      : O extends "events"
        ? HeardEvents<S, W[K][O]>
        : Problem<`A webhook has a secret and events, and no "${O & string}".`>;
  };
};
type OwnEvents<E> = {
  readonly [K in keyof E]: K extends `${FirstWordOfPakshi}.${string}`
    ? Problem<`Pakshi sends events that start like "${K}" itself. Choose another first word.`>
    : K extends `${string}.${string}`
      ? K extends Uncapitalize<K>
        ? EventFields<K, E[K]>
        : Problem<`Start "${K}" with a small letter.`>
      : Problem<`Write what "${K & string}" is about, a dot and what happened, as in "workshop.confirmed".`>;
};
/** The fields of one event, or what is wrong with them. */
type EventFields<K, F> = F extends { readonly eventId: unknown }
  ? Problem<`Pakshi gives each event an eventId. Choose another name for that field of "${K & string}".`>
  : F;
/** The events of an extension, which have no dot. */
export type EventCheck<E> = { readonly [K in keyof E]: EventFields<K, E[K]> };
/** A definition while it is written: any of its keys may still be missing. */
export type Written = { readonly [K in keyof SiteDefinition]?: SiteDefinition[K] };
/**
 * Whether the compiler gave up on what was written, because a value has the wrong type. It then
 * checks against `Written` itself and names that value, and nothing here may add to it.
 */
type GaveUp<S> = [Written] extends [S] ? true : false;
export type Check<S> = {
  readonly [K in keyof S]: GaveUp<S> extends true
    ? S[K]
    : K extends keyof SiteDefinition
      ? [Needing<S, K>] extends [never]
        ? Part<S, K>
        : Problem<Needing<S, K>>
      : Problem<UnknownKey<K>>;
};
/** What a key is called in other tools, or that Pakshi has none like it. */
type UnknownKey<K> = K extends "collections" | "schema" | "models" | "tables"
  ? 'Pakshi calls this "data". Write data: { ... }.'
  : K extends "auth" | "users"
    ? 'Pakshi calls this "accounts". Write accounts: { join: "anyone" }.'
    : K extends "locales" | "i18n"
      ? 'Pakshi calls this "languages". Write languages: ["en", "fr"].'
      : K extends "timezone" | "tz"
        ? "Write timeZone, with a capital Z."
        : K extends "stripe" | "razorpay"
          ? 'Write payments: { currencies: { GBP: "stripe" } }.'
          : K extends "routes"
            ? "Pages are files in src/routes."
            : K extends "plugins"
              ? 'Pakshi calls this "extensions".'
              : `Pakshi has no "${K & string}". Put another author's feature in modules or extensions.`;

/** What a site must say about itself. A missing one is reported by its name. */
export type Missing<S> = GaveUp<S> extends true ? unknown : MustSay<S>;
type MustSay<S> = (S extends { name: string }
  ? unknown
  : { readonly name: Problem<'Give the site its name, as in name: "Mill Street Bakery".'> }) &
  (S extends { timeZone: string }
    ? unknown
    : {
        readonly timeZone: Problem<'Say where the business is, as in timeZone: "Europe/London". Dates and jobs follow it.'>;
      }) &
  (S extends { languages: readonly string[] }
    ? unknown
    : {
        readonly languages: Problem<'Say which languages the site is in, as in languages: ["en-GB"]. The first is the main one.'>;
      }) &
  (S extends { data: object }
    ? unknown
    : {
        readonly data: Problem<"Say what the site stores, as in data: { home: single({ fields: { ... } }) }.">;
      });
/**
 * The definition as it was written, with what is missing filled in, so that one mistake doesn't take
 * the types from the rest of the site.
 */
export type Whole<S> = S extends SiteDefinition
  ? S
  : Simplify<
        Omit<S, "name" | "timeZone" | "languages" | "data"> & {
          name: string;
          timeZone: string;
          languages: S extends { languages: infer L extends readonly [string, ...string[]] }
            ? L
            : readonly [string];
          data: S extends { data: infer D extends Collections } ? D : {};
        }
      > extends infer W extends SiteDefinition
    ? W
    : SiteDefinition;
