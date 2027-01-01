import { refuseToRun } from "@repo/module/site";

import { currentContext, originOf, requireVisitor } from "./calling/context.ts";
import { type BatchOptions, runBatch } from "./data/batch.ts";
import { collectionClient } from "./data/client.ts";
import { modulesClient } from "./definition/added-module.ts";
import { accessClient, accessSystem } from "./features/access.ts";
import { accountsClient, accountsSystem } from "./features/accounts.ts";
import { emailClient } from "./features/email.ts";
import { invoiceClient } from "./features/invoices.ts";
import { menusClient } from "./features/menus.ts";
import { paymentsClient } from "./features/payments.ts";
import { searchClient } from "./features/search.ts";
import { shopClient } from "./features/shop.ts";
import { handlersClient } from "./handlers/client.ts";
import type { DescribeEvent } from "./handlers/emit.ts";
import { webhooksClient } from "./handlers/outgoing.ts";
import type { HandlerRegistry } from "./handlers/registry.ts";
import { languageHere, type Scope } from "./scope.ts";
import { at, now, today, onDay } from "./time.ts";

/** The same site for the visitor and for the business. */
export interface Scopes {
  readonly visitor: Scope;
  readonly business: Scope;
}

/** What a site and each of its extensions can do, before their types narrow it. */
export function clientOf(
  { visitor, business }: Scopes,
  collections: readonly string[],
  registry: HandlerRegistry,
  describeEvent: DescribeEvent,
) {
  const { definition } = visitor;
  const { timeZone } = definition;
  const email = emailClient(business);
  const system = partsOf(business, collections, describeEvent, {
    accounts: accountsSystem(business),
    access: accessSystem(business),
  });
  const page = partsOf(visitor, collections, describeEvent, {
    accounts: accountsClient(visitor),
    access: accessClient(visitor),
  });
  return define(page, {
    get email() {
      return refuseToRun("businessSends");
    },
    system: define(system, {
      restoreId: () => business.ask("data.restore_id", {}),
      get invoices() {
        return definition.payments ? invoiceClient(business) : refuseToRun("payments");
      },
      webhooks: webhooksClient(business),
      get email() {
        return definition.email ? email : refuseToRun("email");
      },
    }),
    timeZone,
    get language() {
      return languageHere(definition);
    },
    now,
    dayRange: (day?: string) => onDay(timeZone, day),
    today: (shift?: { readonly days: number }) => today(timeZone, shift),
    at: (day: string, time: string) => at(timeZone, day, time),
    url: (path: string) => originOf(currentContext()) + path,
    async rateLimit(
      name: string,
      { times, per, for: other }: { times: number; per: "minute" | "hour" | "day"; for?: string },
    ) {
      if (other === undefined)
        requireVisitor(
          "site.rateLimit counts what a visitor does, and a handler has none. Say who does it with `for`.",
        );
      const { ask } = other === undefined ? visitor : business;
      await ask("limits.take", { name, times, per, for: other ?? null });
    },
    async track(name: string, properties: Readonly<Record<string, string>>) {
      await visitor.ask("visits.track", { name, properties }).catch(() => undefined);
    },
    async emit(...event: Parameters<DescribeEvent>) {
      await business.ask("events.emit", describeEvent(...event));
    },
    ...handlersClient(business, registry),
  });
}

/** What `site` and `site.system` both have, each for whom it acts. */
function partsOf<Accounts, Access>(
  scope: Scope,
  collections: readonly string[],
  describeEvent: DescribeEvent,
  { accounts, access }: { readonly accounts: Accounts; readonly access: Access },
) {
  const { definition } = scope;
  const payments = paymentsClient(scope);
  const shop = shopClient(scope);
  const search = searchClient(scope);
  const menus = menusClient(scope);
  return {
    data: Object.fromEntries(collections.map((name) => [name, collectionClient(scope, name)])),
    batch: (write: Parameters<typeof runBatch>[3], options?: BatchOptions) =>
      runBatch(scope, collections, describeEvent, write, options),
    modules: modulesClient(scope),
    get accounts() {
      return definition.accounts ? accounts : refuseToRun("accounts");
    },
    get access() {
      return definition.accounts ? access : refuseToRun("access");
    },
    get payments() {
      return definition.payments ? payments : refuseToRun("payments");
    },
    get shop() {
      return definition.shop ? shop : refuseToRun("shop");
    },
    get search() {
      return definition.search ? search : refuseToRun("search");
    },
    get menus() {
      return definition.menus ? menus : refuseToRun("menus");
    },
  };
}

/** Adds to it without reading a part that throws when it isn't turned on. */
const define = <Parts extends object, More extends object>(parts: Parts, more: More) =>
  // SAFETY: It has the properties of both now.
  Object.defineProperties(parts, Object.getOwnPropertyDescriptors(more)) as Parts & More;
