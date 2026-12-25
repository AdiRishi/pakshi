import { wireDate } from "@repo/definition";

import type { Collection } from "../data/collections.ts";
import type { ValueObject } from "../data/value.ts";
import type { SiteDefinition } from "../definition/site-definition.ts";
import { requireVisitor } from "../runtime/context.ts";
import { collectionOf, withFullNames, type Scope } from "../scope.ts";
import type { AccountOf } from "./accounts.ts";

export type Opens<S extends SiteDefinition> = {
  /** One ID, several, or "all" for everything in this collection, now and later. */
  readonly [
    N in keyof S["data"] as S["data"][N] extends Collection<"single", any, any, any> ? never : N
  ]?: string | readonly string[];
};
export interface Access<S extends SiteDefinition> {
  /** Whether the visitor may open this. `false` if they aren't signed in. `has("recipes", "all")` asks whether they may open everything in it. Pass `accountId` to ask about anyone else, or in src/handlers. */
  has(
    collection: keyof Opens<S> & string,
    id: string,
    options?: { accountId: string },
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
interface HolderPage {
  readonly items: readonly Holder<ValueObject>[];
  readonly nextCursor: string | null;
}

export function accessClient(scope: Scope) {
  const { ask } = scope;
  return {
    async has(collection: string, id: string, options?: { readonly accountId: string }) {
      if (!options) requireVisitor("A job has no visitor. Pass { accountId }.");
      return ask<boolean>("access.has", {
        collection: collectionOf(scope, collection).fullName,
        id,
        accountId: options?.accountId ?? null,
      });
    },
    async *holders(collection: string) {
      let cursor: string | null = null;
      do {
        const page: HolderPage = await ask("access.holders", {
          collection: collectionOf(scope, collection).fullName,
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
      ask<void>("access.give", {
        accountId,
        opens: withFullNames(scope, opens),
        until: until ? wireDate(until) : null,
      }),
    end: async ({ accountId, opens }: { accountId: string; opens: WrittenOpens }) =>
      ask<void>("access.end", { accountId, opens: withFullNames(scope, opens) }),
  };
}
