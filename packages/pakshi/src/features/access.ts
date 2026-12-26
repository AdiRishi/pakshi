import { wireDate } from "@repo/definition/wire";
import type { Collection, ReferenceField } from "@repo/module/site";

import type { Answer } from "../calling/calls.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import { collectionOf, withFullNames, type Scope } from "../scope.ts";
import type { Person, PersonOf } from "./accounts.ts";

export type Opens<S extends SiteDefinition> = {
  /** One ID, several, or "all" for everything in this collection, now and later. */
  readonly [
    N in keyof S["data"] as S["data"][N] extends Collection<"single", any, any, any> ? never : N
  ]?: string | readonly string[];
};
export interface Access<S extends SiteDefinition> {
  /** Whether the visitor may open this. `false` if they aren't signed in. `has("recipes", "all")` asks whether they may open everything in it. */
  has(collection: keyof Opens<S> & string, id: string): Promise<boolean>;
}
/** Where a field of accounts points, such as `families` with `familyId: field.reference({ to: "families" })`. */
type Shared<S extends SiteDefinition> = S["accounts"] extends { readonly fields: infer F }
  ? {
      [K in keyof F]: F[K] extends ReferenceField<infer To, any, any, any, any> ? To : never;
    }[keyof F]
  : never;
/**
 * Who gets it: a person, or everybody whose account points at a record, as in `{ to: { families: id } }`.
 * They have it for as long as they belong there.
 */
export type Whose<S extends SiteDefinition> =
  | { readonly accountId: string; readonly to?: never }
  | {
      readonly to: { readonly [N in Shared<S>]: { readonly [K in N]: string } }[Shared<S>];
      readonly accountId?: never;
    };
export interface AccessSystem<S extends SiteDefinition> {
  /** Whether this account may open an entry, or everything with "all". */
  has(collection: keyof Opens<S> & string, id: string, whose: Whose<S>): Promise<boolean>;
  /** Everyone who may open something in this collection now, one row for each person. */
  holders(collection: keyof Opens<S> & string): AsyncIterable<Holder<PersonOf<S>>>;
  /**
   * Gives access without a payment, to a person or with `to` to a record that accounts point at. An
   * empty list is refused as "invalid".
   */
  give(access: Whose<S> & { opens: NonEmpty<Opens<S>>; until?: Date }): Promise<void>;
  /**
   * Ends what `give` or staff gave. It leaves paid access alone: refund the payment for that. What a
   * record has ends only here. No refund ends it by itself, neither all of a payment nor a part, so do
   * it in your handler of `payment.refunded`, once `payment.status` is "refunded".
   */
  end(access: Whose<S> & { opens: NonEmpty<Opens<S>> }): Promise<void>;
}
export interface Holder<A> {
  readonly account: A;
  /** One for each payment, subscription or gift, oldest first. */
  readonly grants: readonly [Grant, ...Grant[]];
}
interface Grant {
  /** An ID, or "all". */
  readonly opens: string;
  readonly since: Date;
  /** When it ends, or `null` if it doesn't. For a subscription, the end of what is paid for. */
  readonly until: Date | null;
}

export type NonEmpty<T> = { [K in keyof T]-?: Required<Pick<T, K>> & T }[keyof T];

/** What `opens` says, for any collections. */
export interface WrittenOpens {
  readonly [collection: string]: string | readonly string[] | undefined;
}

export const accessClient = (scope: Scope) => ({
  async has(collection: string, id: string) {
    return scope.ask("access.has", {
      collection: collectionOf(scope, collection).fullName,
      id,
    });
  },
});

/** The record that `to` names. */
function holderOf(scope: Scope, to: { readonly [collection: string]: string }) {
  const [[name, id] = [], ...others] = Object.entries(to);
  if (name === undefined || id === undefined || others.length)
    throw new Error("Name one record in to, as in { to: { families: family.id } }.");
  return { collection: collectionOf(scope, name).fullName, id };
}
type WrittenWhose =
  | { readonly accountId: string; readonly to?: undefined }
  | { readonly to: { readonly [collection: string]: string } };

export function accessSystem(scope: Scope) {
  const { ask } = scope;
  return {
    has: async (collection: string, id: string, whose: WrittenWhose) =>
      ask("access.has", {
        collection: collectionOf(scope, collection).fullName,
        id,
        ...(whose.to ? { to: holderOf(scope, whose.to) } : { accountId: whose.accountId }),
      }),
    async *holders(collection: string): AsyncGenerator<Holder<Person>, void> {
      let cursor: string | null = null;
      do {
        const page: Answer<"access.holders"> = await ask("access.holders", {
          collection: collectionOf(scope, collection).fullName,
          limit: 100,
          cursor,
        });
        yield* page.items;
        cursor = page.nextCursor;
      } while (cursor !== null);
    },
    async give({ opens, until, ...whose }: WrittenWhose & { opens: WrittenOpens; until?: Date }) {
      const given = {
        opens: withFullNames(scope, opens),
        until: until ? wireDate(until) : null,
      };
      return whose.to
        ? ask("access.share", { ...holderOf(scope, whose.to), ...given })
        : ask("access.give", { accountId: whose.accountId, ...given });
    },
    async end({ opens, ...whose }: WrittenWhose & { opens: WrittenOpens }) {
      const named = { opens: withFullNames(scope, opens) };
      return whose.to
        ? ask("access.unshare", { ...holderOf(scope, whose.to), ...named })
        : ask("access.end", { accountId: whose.accountId, ...named });
    },
  };
}
