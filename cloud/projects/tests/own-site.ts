import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  Account,
  backUp,
  openBackup,
  Cloudflare,
  Credentials,
  deploySite,
  openToBackUp,
  planDeployment,
  restoreSite,
  type SiteBuild,
} from "@repo/deploy";
import { accountId, fakeAccount, type FakeAccount } from "@repo/testing/cloudflare";
import { fillShop } from "@repo/testing/cloudflare/shop-data";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { quickClock } from "./clock.ts";
import { readPage, runtimeOf, siteOf } from "./project.ts";

export { siteOf };

/** What the `pakshi` command does on the computer of whoever makes or restores a backup. */
export const onComputer = <A, E>(
  work: Effect.Effect<
    A,
    E,
    Layer.Success<typeof NodeServices.layer | typeof FetchHttpClient.layer>
  >,
  fetch: typeof globalThis.fetch,
) =>
  Effect.runPromise(
    work.pipe(
      Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provideService(Clock.Clock, quickClock()),
    ),
  );

export async function shopBackup(folder: string) {
  const shop = openOwnSite("shop");
  const build = siteOf("shop");
  await shop.deploy(build);
  const database = shop.account.databases.get("shop-runtime");
  if (!database) throw new Error("Missing shop database");
  fillShop(database.sql, shop.account.files, 5, build.definition);
  await shop.backUp(folder);
  return onComputer(openBackup(folder), shop.account.fetch);
}

/** A site in its owner's Cloudflare account, and what the `pakshi` command does with it. */
export function openOwnSite(name: string, account: FakeAccount = fakeAccount()) {
  const layers = Cloudflare.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Account, { id: accountId }),
        Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(account.token)) }),
        Layer.succeed(Clock.Clock, quickClock()),
        FetchHttpClient.layer.pipe(
          Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, account.fetch)),
        ),
        NodeServices.layer,
      ),
    ),
  );
  const run = <A, E>(work: Effect.Effect<A, E, Layer.Success<typeof layers>>) =>
    Effect.runPromise(Effect.provide(work, layers));
  const deploymentOf = (build: SiteBuild) => ({
    name,
    visitors: null,
    build,
    runtime: runtimeOf("first"),
    services: {},
  });
  return {
    account,
    deploy: (build: SiteBuild) =>
      run(Effect.flatMap(planDeployment(deploymentOf(build)), deploySite)),
    backUp: (folder: string) =>
      run(Effect.flatMap(openToBackUp(name), (site) => backUp(site, folder))),
    restore: (backup: Parameters<typeof restoreSite>[1], build: SiteBuild) =>
      run(
        restoreSite(deploymentOf(build), backup, ({ source }) =>
          Effect.succeed({
            source,
            staffRevision: null,
            accessRevision: null,
            accounts: [],
            files: [],
          }),
        ),
      ),
    page: async () => readPage(await account.visit(`https://${name}.try.workers.dev`)),
  };
}
