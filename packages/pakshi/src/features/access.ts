import { wireDate } from "@repo/definition/wire";
import type { Collection } from "@repo/module/site";

import type { Answer } from "../calling/calls.ts";
import { requireVisitor } from "../calling/context.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import { collectionOf, withFullNames, type Scope } from "../scope.ts";
import type { Account, AccountOf } from "./accounts.ts";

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
export interface AccessSystem<S extends SiteDefinition> {
  /** Whether this account may open an entry, or everything with "all". */
  has(
    collection: keyof Opens<S> & string,
    id: string,
    whose: { accountId: string },
  ): Promise<boolean>;
  /** Everyone who may open something in this collection now, one row for each person. */
  holders(collection: keyof Opens<S> & string): AsyncIterable<Holder<AccountOf<S>>>;
  /** Gives access without a payment. An empty list is refused as "invalid". */
  give(access: { accountId: string; opens: NonEmpty<Opens<S>>; until?: Date }): Promise<void>;
  /** Ends what `give` or staff gave. It leaves paid access alone: refund the payment for that. */
  end(access: { accountId: string; opens: NonEmpty<Opens<S>> }): Promise<void>;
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
    requireVisitor("A job has no visitor. Use site.system.access.has with { accountId }.");
    return scope.ask("access.has", {
      collection: collectionOf(scope, collection).fullName,
      id,
    });
  },
});

export function accessSystem(scope: Scope) {
  const { askAsBusiness: ask } = scope;
  return {
    has: async (collection: string, id: string, { accountId }: { readonly accountId: string }) =>
      ask("access.has", {
        collection: collectionOf(scope, collection).fullName,
        id,
        accountId,
      }),
    async *holders(collection: string): AsyncGenerator<Holder<Account>, void> {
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
    give: async ({
      accountId,
      opens,
      until,
    }: {
      accountId: string;
      opens: WrittenOpens;
      until?: Date;
    }) =>
      ask("access.give", {
        accountId,
        opens: withFullNames(scope, opens),
        until: until ? wireDate(until) : null,
      }),
    end: async ({ accountId, opens }: { accountId: string; opens: WrittenOpens }) =>
      ask("access.end", { accountId, opens: withFullNames(scope, opens) }),
  };
}
