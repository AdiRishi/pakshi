import { refuseToRun } from "@repo/module/site";

import { currentContext, requireVisitor } from "./calling/context.ts";
import { runBatch } from "./data/batch.ts";
import { collectionClient } from "./data/client.ts";
import { accessClient, accessSystem } from "./features/access.ts";
import { accountsClient } from "./features/accounts.ts";
import { emailClient } from "./features/email.ts";
import { menusClient } from "./features/menus.ts";
import { paymentsClient } from "./features/payments.ts";
import { searchClient } from "./features/search.ts";
import { shopClient } from "./features/shop.ts";
import { handlersClient } from "./handlers/client.ts";
import type { HandlerRegistry } from "./handlers/registry.ts";
import type { Scope } from "./scope.ts";
import { at, now, today } from "./time.ts";

/** What a site and each of its extensions can do, before their types narrow it. */
export function clientOf(scope: Scope, collections: readonly string[], registry: HandlerRegistry) {
  const { ask, definition } = scope;
  const { timeZone } = definition;
  const accounts = accountsClient(scope);
  const access = accessClient(scope);
  const accessForBusiness = accessSystem(scope);
  const payments = paymentsClient(scope);
  const shop = shopClient(scope);
  const email = emailClient(scope);
  const search = searchClient(scope);
  const menus = menusClient(scope);
  return {
    data: Object.fromEntries(collections.map((name) => [name, collectionClient(scope, name)])),
    batch: (write: Parameters<typeof runBatch>[2]) => runBatch(scope, collections, write),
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
    get email() {
      return definition.email ? email : refuseToRun("email");
    },
    get search() {
      return definition.search ? search : refuseToRun("search");
    },
    get menus() {
      return definition.menus ? menus : refuseToRun("menus");
    },
    system: {
      get access() {
        return definition.accounts ? accessForBusiness : refuseToRun("access");
      },
    },
    now,
    today: (shift?: { readonly days: number }) => today(timeZone, shift),
    at: (day: string, time: string) => at(timeZone, day, time),
    url: (path: string) => currentContext().origin + path,
    async rateLimit(
      name: string,
      { times, per, for: other }: { times: number; per: "minute" | "hour" | "day"; for?: string },
    ) {
      if (other === undefined)
        requireVisitor(
          "site.rateLimit counts what a visitor does, and a handler has none. Say who does it with `for`.",
        );
      await ask("limits.take", { name, times, per, for: other ?? null });
    },
    ...handlersClient(scope, registry),
  };
}
