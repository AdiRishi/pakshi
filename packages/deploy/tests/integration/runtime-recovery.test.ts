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

it("restores the working Runtime without undoing a site secret change", async () => {
  const shop = openShop();
  const build = (page: string) => buildOf(page, { secrets: ["CRM_KEY"] });
  await shop.setSecret("CRM_KEY", "original", ["CRM_KEY"]);
  await shop.deploy(build("original"), "working");
  const { earlier, readiness } = pauseReadiness(shop.account);
  const attempt = earlier.deploy(build("new"), "broken shell");
  const result = readiness.during(attempt, () => shop.setSecret("CRM_KEY", "rotated", ["CRM_KEY"]));
  await expect.soft(result).rejects.toMatchObject({ _tag: "NoAnswer" });
  expect(await shop.page()).toMatchObject({
    page: "original",
    release: 1,
    secrets: { CRM_KEY: "rotated" },
  });
  expect(await shop.status()).toMatchObject({
    release: 1,
    runtime: shop.runtimeVersion("working"),
    unfinished: false,
  });
});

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
  expect(await shop.status()).toMatchObject({ release: 1, unfinished: false });
});

function pauseRollback(account: FakeAccount, when: "before" | "after") {
  const original = account.liveVersion("shop-runtime")?.id;
  if (!original) throw new Error("The shop needs a live Runtime.");
  const rollback = pauseRequest();
  const earlier = openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/status") && request.headers.has(versionHeaderName))
        return new Response("unavailable", { status: 503 });
      if (
        request.method === "POST" &&
        request.url.endsWith("/shop-runtime/deployments") &&
        (await request.clone().text()).includes(original)
      ) {
        if (when === "after") {
          await account.fetch(request);
          await rollback.wait();
          throw new TypeError("Connection reset");
        }
        await rollback.wait();
      }
      return account.fetch(request);
    },
  });
  return { earlier, rollback };
}

it("keeps the next release when the reply to a Runtime rollback is lost", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const { earlier, rollback } = pauseRollback(shop.account, "after");
  const attempt = earlier.deploy(buildOf("earlier"), "upgrade");
  const result = rollback.during(attempt, () => shop.deploy(buildOf("newer"), "new"));
  await expect.soft(result).rejects.toMatchObject({ _tag: "CloudflareError", status: 0 });
  expect(await shop.status()).toMatchObject({
    release: 2,
    runtime: shop.runtimeVersion("new"),
    unfinished: false,
  });
});

it("reports a late Runtime rollback until the owner redeploys the intended build", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const { earlier, rollback } = pauseRollback(shop.account, "before");
  const publish = () => shop.deploy(buildOf("newer"), "new");
  const attempt = earlier.deploy(buildOf("earlier"), "upgrade");
  await expect.soft(rollback.during(attempt, publish)).rejects.toMatchObject({
    _tag: "RuntimeRecoveryConflict",
  });
  expect(await shop.page()).toMatchObject({ page: "newer", release: 2 });
  expect.soft(await shop.status()).toMatchObject({ release: 2, unfinished: true });

  const { release } = await publish();
  expect(await shop.page()).toMatchObject({ page: "newer", release });
  expect(await shop.status()).toMatchObject({
    release,
    runtime: shop.runtimeVersion("new"),
    unfinished: false,
  });
});

function loseRuntimeSwitch(account: FakeAccount, beforeDisconnect?: () => Promise<void>) {
  let lost = false;
  return openShop({
    ...account,
    async fetch(input, init) {
      const request = new Request(input, init);
      const response = await account.fetch(request);
      if (!lost && request.method === "POST" && request.url.endsWith("/shop-runtime/deployments")) {
        lost = true;
        await beforeDisconnect?.();
        throw new TypeError("Connection reset");
      }
      return response;
    },
  });
}

it("keeps the newer site's Runtime when the previous upgrade loses its switch reply", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const earlier = loseRuntimeSwitch(shop.account, async () => {
    await shop.deploy(buildOf("winner"), "latest");
  });
  await expect.soft(earlier.deploy(buildOf("earlier"), "upgrade")).rejects.toMatchObject({
    _tag: "CloudflareError",
    status: 0,
  });
  expect(await shop.page()).toMatchObject({ page: "winner", release: 2 });
  expect(await shop.status()).toMatchObject({
    release: 2,
    runtime: shop.runtimeVersion("latest"),
    unfinished: false,
  });
});

it("finishes the intended upgrade on a fresh deploy after losing the Runtime switch reply", async () => {
  const shop = openShop();
  await shop.deploy(buildOf("original"));
  const upgrade = buildOf("upgrade");
  const interrupted = loseRuntimeSwitch(shop.account);
  await expect.soft(interrupted.deploy(upgrade, "next")).rejects.toMatchObject({
    _tag: "CloudflareError",
    status: 0,
  });
  expect(await shop.page()).toMatchObject({ page: "original", release: 1 });
  await shop.deploy(upgrade, "next");
  expect(await shop.page()).toMatchObject({ page: "upgrade", release: 2 });
  expect(await shop.status()).toMatchObject({
    release: 2,
    runtime: shop.runtimeVersion("next"),
    unfinished: false,
  });
});
