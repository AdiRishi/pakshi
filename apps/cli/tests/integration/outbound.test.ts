import { Account, Cloudflare, Credentials, findWorker } from "@repo/deploy";
import { accountId, codeOf, fakeAccount } from "@repo/testing/cloudflare";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { Miniflare } from "miniflare";
import { expect, it } from "vitest";

import { ensureOutbound } from "../../src/host/outbound.ts";

const name = "club-outbound";

function installation() {
  const account = fakeAccount();
  const install = (directory = "directory") =>
    findWorker(name).pipe(
      Effect.flatMap((worker) => ensureOutbound("club", directory, worker)),
      Effect.provide(Cloudflare.layer),
      Effect.provideService(Account, { id: accountId }),
      Effect.provideService(Credentials, { token: Effect.succeed(Redacted.make(account.token)) }),
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, account.fetch),
      Effect.runPromise,
    );
  return { account, install };
}

it("denies preview traffic without a public URL or access to any bindings", async ({
  onTestFinished,
}) => {
  const { account, install } = installation();
  await install();
  const worker = account.workers.get(name);
  expect(worker?.subdomain).toEqual({ enabled: false, previews_enabled: false });
  const live = account.liveVersion(name);
  if (!live) throw new Error("Missing outbound Worker");
  expect(live.bindings).toEqual([]);
  const local = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name,
          compatibilityDate: live.compatibility_date,
          manifest: {
            mainModule: live.main_module,
            modules: { [live.main_module]: { type: "esm", contents: codeOf(live) } },
          },
        },
      },
    ],
  });
  onTestFinished(() => local.dispose());
  const outbound = await local.getWorker(name);
  expect((await outbound.fetch("https://provider.example/files.json")).status).toBe(404);
  expect((await outbound.fetch("https://provider.example/charge", { method: "POST" })).status).toBe(
    404,
  );
});

it("keeps the attached version on upgrade and refuses to share it with another directory", async () => {
  const { account, install } = installation();
  await install();
  const version = account.liveVersion(name)?.id;
  await install();
  await expect(install("another")).rejects.toThrow("already in use");
  expect(account.liveVersion(name)?.id).toBe(version);
});

it("refuses a replacement even when it still has the installation tag", async () => {
  const { account, install } = installation();
  await install();
  const worker = account.workers.get(name);
  const live = account.liveVersion(name);
  if (!worker || !live) throw new Error("Missing outbound Worker");
  worker.versions[0] = {
    ...live,
    modules: live.modules.map((file) => ({
      ...file,
      content_base64: Buffer.from(
        "export default { fetch: () => new Response('changed') }",
      ).toString("base64"),
    })),
  };
  await expect(install()).rejects.toThrow("couldn't verify");
});

it("refuses a traffic split even when most requests reach the verified responder", async () => {
  const { account, install } = installation();
  await install();
  const worker = account.workers.get(name);
  const live = account.liveVersion(name);
  if (!worker || !live) throw new Error("Missing outbound Worker");
  worker.deployments.unshift([
    { version_id: live.id, percentage: 99 },
    { version_id: "other", percentage: 1 },
  ]);
  await expect(install()).rejects.toThrow("couldn't verify");
});
