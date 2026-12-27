import { versionHeaderName } from "@repo/definition/hosting";
import type { FakeAccount } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { buildOf, openShop } from "../shop.ts";

function pauseRequest() {
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  return {
    wait() {
      paused.resolve();
      return resume.promise;
    },
    async during<A, B>(attempt: Promise<A>, work: () => Promise<B>) {
      try {
        await Promise.race([paused.promise, attempt]);
        await work();
      } finally {
        resume.resolve();
        await Promise.allSettled([attempt]);
      }
      return attempt;
    },
  };
}

function pauseReadiness(account: FakeAccount, unavailable = false) {
  const readiness = pauseRequest();
  const earlier = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/status") && request.headers.has(versionHeaderName)) {
        await readiness.wait();
        if (unavailable) return new Response("unavailable", { status: 503 });
      }
      return account.fetch(request);
    },
  });
  return { earlier, readiness };
}

it.each(["shared", "different"])(
  "keeps a newer release on its %s Runtime when the earlier deploy fails readiness",
  async (runtime) => {
    const shop = openShop();
    await shop.deploy(buildOf("original"));
    const { earlier, readiness } = pauseReadiness(shop.account, runtime === "shared");
    const attempt = earlier.deploy(buildOf("earlier"), "shared");
    const result = readiness.during(attempt, () => shop.deploy(buildOf("newer"), runtime));
    await expect.soft(result).rejects.toMatchObject({ _tag: "SiteChanged" });
    expect(await shop.page()).toMatchObject({ page: "newer", release: 2 });
    expect(await shop.status()).toMatchObject({
      release: 2,
      unfinished: false,
      runtime: shop.runtimeVersion(runtime),
    });
  },
);

it("keeps a Runtime secret changed while an upgrade waits for readiness", async () => {
  const shop = openShop();
  const selling = buildOf("original", { payments: { currencies: { GBP: "stripe" } } });
  await shop.setSecret("STRIPE_ACCOUNT", "acct_1");
  await shop.deploy(selling);
  const { earlier, readiness } = pauseReadiness(shop.account);
  const attempt = earlier.deploy(buildOf("earlier"), "upgrade");
  const result = readiness.during(attempt, () => shop.setSecret("STRIPE_SECRET_KEY", "rotated"));
  await expect.soft(result).rejects.toMatchObject({ _tag: "SiteChanged" });
  expect((await shop.plan(selling)).secrets.payments).toEqual([]);
});

it("keeps the next release when the reply to a Runtime rollback is lost", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const { account } = shop;
  const original = account.liveVersion("shop-runtime")?.id;
  const reply = pauseRequest();
  const earlier = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      const response = await account.fetch(request);
      if (
        request.method === "POST" &&
        request.url.endsWith("/shop-runtime/deployments") &&
        account.liveVersion("shop-runtime")?.id === original
      ) {
        await reply.wait();
        throw new TypeError("Connection reset");
      }
      return response;
    },
  });

  const attempt = earlier.deploy(buildOf("broken"), "broken shell");
  const result = reply.during(attempt, () => shop.deploy(buildOf("newer"), "new"));
  await expect.soft(result).rejects.toMatchObject({ _tag: "CloudflareError", status: 0 });
  expect(await shop.status()).toMatchObject({ release: 2, runtime: shop.runtimeVersion("new") });
});
