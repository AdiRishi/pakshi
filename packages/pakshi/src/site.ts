import type { Json } from "@repo/definition/wire";
import type {
  Actor,
  JsonObject,
  Problem,
  TurnedOff,
  Say,
  Checked,
  ReadOne,
  Unavailable,
  WhereOf,
  New,
  Filled,
  WorkflowValues,
  ReportRow,
  Field,
  Fields,
  Money,
} from "@repo/module/site";

import type { BatchOptions } from "./data/batch.ts";
import type { BatchClient, DataClient } from "./data/client-types.ts";
import type { ModuleClient } from "./definition/added-module.ts";
import type { FieldsBeside } from "./definition/mistakes.ts";
import type {
  NeedsOf,
  PermissionOf,
  StaffNeeds,
  StudioCollection,
} from "./definition/permissions.ts";
import type { Extension, Language, SiteDefinition } from "./definition/site-definition.ts";
import type { Access, AccessSystem } from "./features/access.ts";
import type { Accounts, AccountsSystem, PersonOf } from "./features/accounts.ts";
import type { Email } from "./features/email.ts";
import type { Invoices } from "./features/invoices.ts";
import type { Menus } from "./features/menus.ts";
import type { Payments } from "./features/payments.ts";
import type { Search } from "./features/search.ts";
import type { ProductOf, Shop, ShopSystem } from "./features/shop.ts";
import type { Audiences } from "./handlers/audiences.ts";
import type { EventHandlers, EventsOf, ExtensionHandlers } from "./handlers/events.ts";
import type { SignedAs } from "./handlers/signatures.ts";
import type { StaffMember } from "./handlers/staff.ts";
import type { MessageName, NamesItself } from "./handlers/webhooks.ts";
import type { Step, Workflow } from "./handlers/workflows.ts";

type Awaitable<T> = T | Promise<T>;
type NotAsync<R> = R extends PromiseLike<unknown> ? Problem<Say<"asyncBatch">> : R;

declare const definition: unique symbol;

/** Sends one of the events in `events` of the definition. */
type Emit<Events, Sent> = <const E extends keyof Events & string>(
  event: Events extends object
    ? E
    : Problem<'Add your events to defineSite, as in events: { "workshop.confirmed": { requestId: field.text() } }.'>,
  values: Events extends { readonly [K in E]: infer F extends Fields } ? New<F> : never,
  options?: { readonly once?: string },
) => Sent;

type AnalyticsEvents<S> = S extends { analytics: { events: infer Events } } ? Events : {};

type SecretName<S extends SiteDefinition> = S["secrets"] extends readonly string[]
  ? S["secrets"][number]
  : never;

/** What `site` and `site.system` both have, with the same names. */
interface Parts<S extends SiteDefinition, A extends Actor> {
  /** Each collection from `data`. In a page, what staff published and the visitor's own records. */
  readonly data: DataClient<
    S["data"],
    A,
    { account: PersonOf<S>; product: ProductOf<S, false> },
    Language<S>
  >;
  /**
   * Saves several changes together, or none of them. Read what you need before it, and use `if` to
   * stop when something changed since. Refusals: those of the writes in it.
   */
  batch<R>(
    changes: (
      data: BatchClient<S["data"], A>,
      /** Sends an event of your own together with these changes, or not at all. */
      more: { readonly emit: Emit<S["events"], void> },
    ) => NotAsync<R>,
    /** Refuse with `condition` if a named account cannot sign in or no longer has the given verified address. */
    options?: A extends "business" ? BatchOptions : never,
  ): Promise<R>;
  readonly payments: S["payments"] extends object ? Payments<S, A> : TurnedOff<Say<"payments">>;
  readonly search: S["search"] extends object ? Search<S> : TurnedOff<Say<"search">>;
  readonly menus: S["menus"] extends object ? Menus<S> : TurnedOff<Say<"menus">>;
  /** The modules by other authors, under the names in `modules`. */
  readonly modules: { readonly [K in keyof S["modules"]]: ModuleClient<S["modules"][K], A> };
}

/** `site.system`: the business itself. */
export interface System<S extends SiteDefinition> extends Parts<S, "business"> {
  /** Changes on each restore or rewind. Before the first restore this is null. */
  restoreId(): Promise<string | null>;
  readonly accounts: S["accounts"] extends object ? AccountsSystem<S> : TurnedOff<Say<"accounts">>;
  readonly access: S["accounts"] extends object ? AccessSystem<S> : TurnedOff<Say<"access">>;
  readonly invoices: S["payments"] extends object ? Invoices : TurnedOff<Say<"payments">>;
  readonly shop: S["shop"] extends object ? ShopSystem<S> : TurnedOff<Say<"shop">>;
  readonly email: S["email"] extends object ? Email<S> : TurnedOff<Say<"email">>;
  /** The services in `webhooks` of the definition. */
  readonly webhooks: {
    readonly [K in keyof S["webhooks"]]: {
      /**
       * Sends this JSON, signed, and again for three days if the service doesn't take it. Returns once
       * it is saved. In `src/handlers`, a repeated run doesn't send it again. Of all with the same
       * `once`, only the first is sent.
       */
      send(body: JsonObject, options?: { readonly once?: string }): Promise<void>;
    };
  };
}

/** What staff choose from in a list, such as the state of an order. */
type ChoicesOf<F extends Fields> = {
  readonly [
    K in keyof F as F[K] extends { kind: "select" | "boolean" } ? K : never
  ]?: F[K] extends Field<"select", infer V, unknown>
    ? V extends readonly (infer One)[]
      ? One
      : V | readonly V[]
    : boolean;
};
/** A collection in Studio, with only the entries or records that have these choices. */
type TargetIn<D> = {
  [N in StudioCollection<D>]: {
    readonly collection: N;
    readonly where?: D[N] extends { fields: infer F extends Fields } ? ChoicesOf<F> : never;
  };
}[StudioCollection<D>];

/** The fields of a collection, and what is inside those that have more in them. */
type PathsIn<F> = {
  [K in keyof F & string]:
    | K
    | (F[K] extends { readonly kind: "list" | "blocks" | "group" } ? `${K}.${string}` : never);
}[keyof F & string];

export type ExtensionHost<S extends SiteDefinition> = Omit<Site<S>, "on"> & ExtensionHandlers<S>;

export interface Site<S extends SiteDefinition>
  extends Parts<S, "visitor">, EventHandlers<EventsOf<S>>, Audiences<S> {
  /** Only for the compiler: what a site was made from, for `pakshi/testing`. */
  readonly [definition]?: S;
  readonly accounts: S["accounts"] extends object ? Accounts<S> : TurnedOff<Say<"accounts">>;
  readonly access: S["accounts"] extends object ? Access<S> : TurnedOff<Say<"access">>;
  /**
   * Acts for the business, and not for the visitor. It is the only one that works in `src/handlers`,
   * where there is no visitor. In a page, return only what this visitor may see.
   */
  readonly system: System<S>;
  readonly shop: S["shop"] extends object ? Shop<S> : TurnedOff<Say<"shop">>;
  readonly email: Unavailable<Say<"businessSends">>;
  readonly secrets: {
    readonly [K in S["secrets"] extends readonly string[] ? S["secrets"][number] : never]: string;
  };
  readonly extensions: {
    readonly [K in keyof S["extensions"]]: S["extensions"][K] extends Extension<infer M, unknown>
      ? M
      : never;
  };

  /** The one of the business, from your definition, for `new Intl.DateTimeFormat("en-GB", { timeZone: site.timeZone })`. */
  readonly timeZone: string;
  /**
   * The language of the page: the one in its address, as in `/hi/courses`, or else the visitor's, or else
   * the first in `languages`. Reads, menus and the cart follow it by themselves. This is for words of
   * your own, as in `words[site.language]`. In a handler it is the first in `languages`.
   */
  readonly language: Language<S>;
  /** The time now. Tests can move it, unlike `new Date()`. */
  now(): Date;
  /** Today's date where the business is, as "2027-02-14". `site.today({ days: 14 })` is two weeks from now. */
  today(shift?: { days: number }): string;
  /** A datetime filter for one business day. Defaults to today. The next day starts outside the range. */
  dayRange(day?: string): { gte: Date; lt: Date };
  /** That time where the business is, as in `site.at("2027-06-01", "09:00")`. A time that the clocks skip is refused as "invalid". One that comes twice is the first. The server's clock is UTC, so `new Date("2027-06-01T09:00")` is another hour. */
  at(day: string, time: string): Date;
  /** The full address of a page, for emails and feeds. */
  url(path: `/${string}`): string;
  /**
   * Throws "too_many" when this visitor has done it too often. `for` counts for somebody else, such as
   * the ID of whoever a key of your own API belongs to.
   */
  rateLimit(
    name: string,
    options: { times: number; per: "minute" | "hour" | "day"; for?: string },
  ): Promise<void>;

  /**
   * Sends an event of your own, from `events` in the definition. It is saved before this returns, and
   * its handlers run after the answer. So a page gives work to the background with it. Of all with the
   * same `once`, only the first is sent. To send it with what you write, or not at all, use the `emit`
   * that `batch` gives you.
   */
  readonly emit: Emit<S["events"], Promise<void>>;
  /** Records a custom analytics event from a visitor action. Only declared choices enter reports. */
  track<const E extends keyof AnalyticsEvents<S> & string>(
    name: E,
    properties: {
      [P in keyof AnalyticsEvents<S>[E]]: AnalyticsEvents<S>[E][P] extends readonly (infer Value)[]
        ? Value
        : never;
    },
  ): Promise<void>;
  /**
   * Runs on a schedule. `cron` follows the site's time zone: "0 6 * * *" is six in the morning. A job
   * has no visitor, so read with `site.system`, as in `site.system.data.bookings.all()`.
   */
  job(
    name: string,
    options: { cron: string; run: (job: { readonly now: Date }) => Awaitable<void> },
  ): void;
  /**
   * Adds a button to each record in Studio. In `run`, return a success message or call
   * `refuse("Check the booking code.")` to tell staff why the action stopped.
   * If a site operation refuses the change, Studio shows its reason automatically.
   */
  action<
    const N extends StudioCollection<S["data"]>,
    const I extends Fields = {},
    const W extends WhereOf<S["data"][N]> = WhereOf<S["data"][N]>,
    const P extends string | readonly string[] = StaffNeeds<S>,
    const Name extends string = string,
  >(
    collection: N,
    name: Name,
    options: {
      label: string;
      /** Shows the button only on records that match. Pakshi checks it again before it runs. */
      when?: W & Checked<W, WhereOf<S["data"][N]>>;
      /** What staff must agree to first. */
      confirm?: string;
      /**
       * What staff need to press it, such as "bookings.edit". Your code then has the rights of the
       * business, so this is what keeps a person out. Studio hides the button from everybody else.
       * Several names in a list must all be theirs, and "any staff" is for whoever sees the record.
       * If the button calls `site.system.payments.refund`, include "payments.refund" here so Studio
       * asks for a code from the staff member's phone before the button runs.
       */
      needs: P & NeedsOf<S, P>;
      /** What staff fill in first. */
      input?: FieldsBeside<S["data"], I>;
      run: (call: {
        readonly record: ReadOne<S["data"][N], true, Language<S>>;
        readonly input: Filled<I>;
        readonly staff: StaffMember<PermissionOf<S>>;
        /** Stops the action and tells staff why. Check before writing. A refusal doesn't undo earlier writes. */
        readonly refuse: (message: string) => never;
        /** The language that staff were looking at. */
        readonly language: Language<S>;
      }) => Awaitable<string | void>;
    },
  ): { readonly collection: N; readonly name: Name; readonly input: I };
  /**
   * A rule of your own for what people save in a collection. It runs before something changes for
   * visitors, once for each language that changes, before staff save a record, and before the answer
   * of a form is kept.
   *
   * `refuse("This day is a holiday.")` stops it with that sentence, and
   * `refuse({ photoCredit: "Who took the photo?" })` puts one beside a field. Inside a list it is
   * `{ "days.2.time": "..." }`. It ends your function. `before` is what is there now, or `null` for
   * something new. It only looks: a write in it is refused. It has two seconds for each entry. What
   * your own code writes isn't checked.
   *
   * Two people who save at the same moment can both pass a rule about other entries. For a number of
   * places use `capacity`, and `unique` for what only one may have.
   */
  check<const N extends keyof S["data"] & string>(
    collection: N,
    run: (call: {
      readonly entry: ReadOne<S["data"][N], true, Language<S>>;
      readonly before: ReadOne<S["data"][N], true, Language<S>> | null;
      /** The language that changes for visitors, the one of the visitor, or the first one for a record. */
      readonly language: Language<S>;
      readonly refuse: (
        why:
          | string
          | {
              readonly [K in PathsIn<S["data"][N] extends { fields: infer F } ? F : {}>]?:
                | string
                | undefined;
            },
      ) => never;
    }) => Awaitable<void>,
  ): void;
  /**
   * Adds a report to Studio. Each time someone opens or exports it, `rows` receives the signed-in
   * staff member. Studio shows the first 1,000 rows. The download includes all rows.
   * `needs` controls access to the report. If the site takes payments, Pakshi hides amounts from
   * staff who lack "payments.read".
   */
  report<
    const F extends Fields,
    const P extends string | readonly string[] = StaffNeeds<S>,
    const Name extends string = string,
  >(
    name: Name,
    options: {
      label: string;
      help?: string;
      needs: P & NeedsOf<S, P>;
      columns: F;
      rows: (call: {
        readonly staff: StaffMember<PermissionOf<S>>;
      }) => Awaitable<readonly ReportRow<F>[]>;
    },
  ): { readonly name: Name; readonly columns: F };
  /**
   * Adds a number to the first page of Studio, which your code works out each time staff open it:
   * `run: async () => ({ value: await site.system.data.alerts.count({ where: { status: "Open" } }) })`.
   * `to` says which list, report or Studio page it leads to. `needs` says who sees it. An amount stays hidden from
   * whoever lacks "payments.read".
   */
  tile<const P extends string | readonly string[] = StaffNeeds<S>>(
    name: string,
    options: {
      label: string;
      needs: P & NeedsOf<S, P>;
      run: (call: { readonly staff: StaffMember<PermissionOf<S>> }) => Awaitable<{
        readonly value: number | Money;
        readonly to?: TargetIn<S["data"]> | { readonly report: string } | { readonly page: string };
      }>;
    },
  ): void;
  /**
   * Hears another service. Give it the address `https://<your site>/pakshi/hooks/<name>`. Pakshi checks
   * who sent a message, answers the sender at once, and calls `run` as it calls any handler: again if
   * it fails, and a single time for a message that comes twice. A message can have 1 MB. A service
   * that signs nothing can't call it: write a server route for that one, and ask the service whether
   * what it says is true.
   */
  webhook<const As extends SignedAs, const I extends Fields = {}>(
    name: string,
    options: {
      signedWith: {
        /**
         * One of `secrets`. While you change it, name two, as in `["CALENDAR_KEY_NEW", "CALENDAR_KEY"]`,
         * so that a message with either of them gets through.
         */
        readonly secret: SecretName<S> | readonly SecretName<S>[];
        /**
         * How the sender signs. "standard" is for whoever follows Standard Webhooks, such as Resend,
         * Clerk and OpenAI. For others, say the header with the HMAC of the body, as in
         * `{ header: "X-Shopify-Hmac-Sha256", hmac: "sha256" }`. For "github", choose
         * `application/json` there.
         */
        readonly as: As;
      };
      /**
       * Fields of the JSON that `run` needs, checked and typed. What isn't named here is left out of
       * `input`, and `body` has it. If one is wrong, the sender hears it and can send the message again,
       * and staff see it on Home. Where one address gets several kinds of messages, such as the "ping"
       * of GitHub, leave this out and read `body`.
       */
      input?: I;
      run: (message: {
        readonly input: Filled<I>;
        /** The JSON in it, or the text if it isn't JSON. */
        readonly body: Json;
        readonly headers: Headers;
        /** Stays the same if the message comes again. Pass it on as `once`. */
        readonly eventId: string;
      }) => Awaitable<void>;
    } & (As extends NamesItself
      ? {
          /** Where the sender's ID of a message is, if it isn't at the usual place. */
          once?: MessageName;
        }
      : {
          /**
           * Where the sender's ID of a message is, so that one that comes twice runs once: in a header,
           * as in `{ header: "X-Shopify-Webhook-Id" }`, or in the JSON, as in `{ field: "event.id" }`.
           * The ID of an order or a person isn't one: every later message about it would be lost.
           */
          once: MessageName;
        }),
  ): void;
  /** Code that can wait for days and continues after a restart. Export it to start it from other files. */
  workflow<const I extends Fields>(
    name: string,
    options: {
      input: I;
      run: (call: { readonly input: WorkflowValues<I>; readonly step: Step }) => Promise<void>;
    },
  ): Workflow<I>;
}
