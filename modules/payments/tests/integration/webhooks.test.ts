import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import {
  NoticeForged,
  type PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
} from "../../src/provider/index.ts";
import { disconnectProviders } from "../../src/runtime.ts";
import { openSite } from "../site.ts";

/** A company that signs its notices with a secret for each webhook, and tells it only once. */
class Company {
  readonly webhooks = new Map<string, { readonly url: string; readonly secret: string }>();

  readonly bankIs: Partial<PaymentProvider> = {
    webhooks: {
      connect: (url, last) =>
        Effect.sync(() => {
          const made = last ?? {
            id: crypto.randomUUID(),
            secret: Redacted.make(crypto.randomUUID()),
          };
          this.webhooks.set(made.id, { url, secret: Redacted.value(made.secret) });
          return { ...made, url };
        }),
      disconnect: (id) => Effect.sync(() => void this.webhooks.delete(id)),
    },
    readNotice: ({ headers }, webhook) =>
      webhook && headers.get("signed-with") === Redacted.value(webhook.secret)
        ? Effect.succeed(null)
        : new NoticeForged({ message: "Somebody else sent this." }),
  };
}

it.each([
  [new ProviderRefused({ message: "Invalid endpoint" }), "Refusal"],
  [new ProviderUnclear({ message: "Response lost", keyRefused: false }), "RetryJob"],
] as const)("reports %s to the activation job as %s", async (failure, tag) => {
  const site = await openSite({
    bankIs: { webhooks: { connect: () => Effect.fail(failure), disconnect: () => Effect.void } },
  });
  await expect(site.goLive()).rejects.toMatchObject({ _tag: tag, message: failure.message });
});

it("keeps one webhook at each provider, reads its notices, and takes it away again", async () => {
  const company = new Company();
  const site = await openSite({ bankIs: company.bankIs });
  const notify = async (url: string, secret: string) => {
    const request = new Request(url, { method: "POST", headers: { "signed-with": secret } });
    const visitor = { session: null, guest: null, address: "203.0.113.7", preview: null };
    return (await site.fetchPage(request, { visitor })).status;
  };
  await site.goLive();
  await site.goLive();
  const made = [...company.webhooks.values()];
  expect(made.map(({ url }) => url)).toEqual([
    "https://school.example/pakshi/webhooks/pretend",
    "https://school.example/pakshi/webhooks/by_link",
  ]);
  for (const { url, secret } of made) {
    expect(await notify(url, secret)).toBe(200);
    expect(await notify(url, "guess")).toBe(400);
  }

  site.useAccount("second");
  expect(await site.during(disconnectProviders)).toHaveLength(2);
  expect(company.webhooks.size).toBe(2);
  site.useAccount("first");
  expect(await site.during(disconnectProviders)).toEqual([]);
  expect(company.webhooks.size).toBe(0);
});
