import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cloudflare, Credentials } from "@repo/deploy";
import { accountId, fakeAccount } from "@repo/testing/cloudflare";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { erasedSince } from "../src/erased.ts";
import { AsJson } from "../src/output.ts";

it("asks before using only the folder's erasures when the original site is gone", async () => {
  const account = fakeAccount();
  const source = {
    account: accountId,
    site: "retired",
    source: "original",
    takenAt: Date.UTC(2026, 11, 26),
    hasPeople: true,
    files: 0,
  };
  const check = (confirm: string | null) =>
    Effect.runPromise(
      erasedSince(
        "copy",
        confirm,
      )(source).pipe(
        Effect.provideService(AsJson, true),
        Effect.provide(Cloudflare.layer.pipe(Layer.provideMerge(FetchHttpClient.layer))),
        Effect.provideService(FetchHttpClient.Fetch, account.fetch),
        Effect.provideService(Credentials, { token: Effect.succeed(Redacted.make(account.token)) }),
        Effect.provide(NodeServices.layer),
      ),
    );
  await expect(check(null)).rejects.toThrow("erased since 2026-12-26T00:00:00.000Z");
  await expect(check("retired")).resolves.toEqual({ accounts: [], files: [] });
});
