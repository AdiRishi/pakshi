import type { Area, Permission } from "@repo/definition";
import type {
  Problem,
  TurnedOff,
  Say,
  Checked,
  ReadOne,
  WhereOf,
  New,
  Read,
  Fields,
} from "@repo/module/site";

import type { BatchClient, DataClient } from "./data/client-types.ts";
import type { FieldProblems } from "./definition/mistakes.ts";
import type { Extension, Language, Several, SiteDefinition } from "./definition/site-definition.ts";
import type { Access, AccessSystem } from "./features/access.ts";
import type { AccountOf, Accounts } from "./features/accounts.ts";
import type { Email } from "./features/email.ts";
import type { Payments } from "./features/payments.ts";
import type { Search } from "./features/search.ts";
import type { Shop } from "./features/shop.ts";
import type { EventsOf, NeedsFeature, NoSuchEvent } from "./handlers/events.ts";
import type { StaffMember } from "./handlers/staff.ts";
import type { Step, Workflow } from "./handlers/workflows.ts";

type Awaitable<T> = T | Promise<T>;
type NotAsync<R> = R extends PromiseLike<unknown> ? Problem<Say<"asyncBatch">> : R;

declare const definition: unique symbol;

export interface Site<S extends SiteDefinition> {
  /** Only for the compiler: what a site was made from, for `pakshi/testing`. */
  readonly [definition]?: S;
  /** Each collection from `data`. */
  readonly data: DataClient<S["data"], AccountOf<S>, Language<S>, Several<S>>;
  /**
   * Saves several changes together, or none of them. Read what you need before it, and use `if` to
   * stop when something changed since. Refusals: those of the writes in it.
   */
  batch<R>(changes: (data: BatchClient<S["data"]>) => NotAsync<R>): Promise<R>;

  readonly accounts: S["accounts"] extends object ? Accounts<S> : TurnedOff<Say<"accounts">>;
  readonly access: S["accounts"] extends object ? Access<S> : TurnedOff<Say<"access">>;
  /**
   * Acts for the business, and not for the visitor. It is what handlers, jobs and workflows use. In a
   * page, check first that this visitor may have what you return.
   */
  readonly system: {
    readonly access: S["accounts"] extends object ? AccessSystem<S> : TurnedOff<Say<"access">>;
  };
  readonly payments: S["payments"] extends object ? Payments<S> : TurnedOff<Say<"payments">>;
  readonly shop: S["shop"] extends object ? Shop<S> : TurnedOff<Say<"shop">>;
  readonly email: S["email"] extends object ? Email : TurnedOff<Say<"email">>;
  readonly search: S["search"] extends object ? Search<S> : TurnedOff<Say<"search">>;
  readonly secrets: {
    readonly [K in S["secrets"] extends readonly string[] ? S["secrets"][number] : never]: string;
  };
  readonly extensions: {
    readonly [K in keyof S["extensions"]]: S["extensions"][K] extends Extension<infer M, any>
      ? M
      : never;
  };

  /** The time now. Tests can move it, unlike `new Date()`. */
  now(): Date;
  /** Today's date where the business is, as "2027-02-14". `site.today({ days: 14 })` is two weeks from now. */
  today(shift?: { days: number }): string;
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
   * Runs after something happened. Call it at the top of a file in `src/handlers`. If it throws, it
   * runs again, so make it safe to repeat. `eventId` stays the same: pass it to other services that
   * must not do something twice.
   */
  on<E extends (keyof EventsOf<S> & string) | keyof NeedsFeature | (string & {})>(
    event: E &
      (E extends keyof EventsOf<S>
        ? unknown
        : E extends keyof NeedsFeature
          ? Problem<`Turn on ${NeedsFeature[E]} in defineSite to get ${E}.`>
          : NoSuchEvent<E>),
    run: (
      event: EventsOf<S>[E & keyof EventsOf<S>] & { readonly eventId: string },
    ) => Awaitable<void>,
  ): void;
  /** Runs on a schedule. `cron` follows the site's time zone: "0 6 * * *" is six in the morning. */
  job(
    name: string,
    options: { cron: string; run: (job: { readonly now: Date }) => Awaitable<void> },
  ): void;
  /** Adds a button to each record in Studio. Staff see the text that `run` returns. If a refusal stops it, they see why, as in "This class is full". */
  action<
    const N extends keyof S["data"] & string,
    const I extends Fields = {},
    const W extends WhereOf<S["data"][N]> = WhereOf<S["data"][N]>,
  >(
    collection: N,
    name: string,
    options: {
      label: string;
      /** Shows the button only on records that match. Pakshi checks it again before it runs. */
      when?: W & Checked<W, WhereOf<S["data"][N]>>;
      /** What staff must agree to first. */
      confirm?: string;
      /**
       * Only for a form: when the button has worked, the message counts as dealt with, and leaves
       * what waits for staff on Studio's first page. If a refusal stops the button, it stays there.
       */
      dealsWithIt?: S["data"][N] extends { made: "form" }
        ? boolean
        : Problem<"Only a message from a form can be dealt with. Records leave Studio's first page when your code changes the field that is in their `waiting`.">;
      /**
       * What staff need to press it. Leave it out for whatever everybody may do who sees the record.
       * "refunds" is for a button that gives money back: it needs "money" and a code from their phone,
       * as Pakshi's own refund does. Studio hides the button from everybody else. Without it,
       * `site.payments.refund` refuses in the middle of the button's code if they may not give money
       * back. "team" and "settings" are for owners.
       */
      needs?: Permission;
      /** What staff fill in first. */
      input?: I & FieldProblems<S["data"], I>;
      run: (call: {
        readonly record: ReadOne<S["data"][N], true, Language<S>>;
        readonly input: Read<I, true>;
        readonly staff: StaffMember;
        /** The language that staff were looking at. */
        readonly language: Language<S>;
      }) => Awaitable<string | void>;
    },
  ): void;
  /**
   * Adds a page to Studio with up to 1,000 rows, which your code works out each time staff open it.
   * Everybody sees it who sees records, unless `needs` names something else, such as "money".
   */
  report<const F extends Fields>(
    name: string,
    options: {
      label: string;
      help?: string;
      needs?: Area;
      columns: F;
      rows: () => Awaitable<readonly New<F>[]>;
    },
  ): void;
  /** Code that can wait for days and continues after a restart. Export it to start it from other files. */
  workflow<const I extends Fields>(
    name: string,
    options: {
      input: I;
      run: (call: { readonly input: Read<I, true>; readonly step: Step }) => Promise<void>;
    },
  ): Workflow<I>;
}
