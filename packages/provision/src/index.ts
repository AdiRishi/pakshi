import * as Cloudflare from "@alchemy.run/cloudflare";
import { deadLetterQueue, jobQueue, jobRetries } from "@repo/jobs";
import type * as Alchemy from "alchemy";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { MinimumLogLevel } from "effect/References";
import * as Schema from "effect/Schema";

class UnsafeProvision extends Data.TaggedError("UnsafeProvision")<{ message: string }> {}

const parseAccountId = Schema.decodeUnknownSync(
  Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u)),
);

export function accountConfig(accountId: string) {
  return ConfigProvider.layerAdd(
    ConfigProvider.fromEnv({ env: { CLOUDFLARE_ACCOUNT_ID: parseAccountId(accountId) } }),
  );
}

const credentials = Effect.fnUntraced(function* (accountId: string) {
  const auth = yield* Cloudflare.CloudflareEnvironment.current;
  if (auth.accountId !== accountId) {
    return yield* new UnsafeProvision({
      message: `Cloudflare credentials target account ${auth.accountId}, expected ${accountId}.`,
    });
  }
  if (auth.type === "apiKey") {
    return yield* new UnsafeProvision({
      message: "Use CLOUDFLARE_API_TOKEN or an Alchemy OAuth profile.",
    });
  }
  return auth.type === "oauth" ? auth.accessToken : auth.apiToken;
});

export function cloudflareToken(accountId: string) {
  const services = Layer.mergeAll(
    AuthProvidersLive,
    PlatformServices,
    FetchHttpClient.layer,
    accountConfig(accountId),
  );
  return credentials(accountId).pipe(
    Effect.provide(Cloudflare.CloudflareApiLive().pipe(Layer.provide(services))),
    Effect.provideService(MinimumLogLevel, "Warning"),
    Effect.scoped,
    Effect.map(Redacted.value),
    Effect.runPromise,
  );
}

/** The queue for background jobs and the one that collects what never succeeded. */
export const jobQueues = Effect.fnUntraced(function* (name: string) {
  const queueName = jobQueue(name);
  return {
    jobs: yield* Cloudflare.Queues.Queue("jobs", { name: queueName }),
    dead: yield* Cloudflare.Queues.Queue("dead-jobs", { name: deadLetterQueue(queueName) }),
  };
});

/** Delivers jobs to a Worker that is already live. */
export const jobConsumers = Effect.fnUntraced(function* (
  { jobs, dead }: Effect.Success<ReturnType<typeof jobQueues>>,
  scriptName: Alchemy.Input<string>,
) {
  yield* Cloudflare.Queues.Consumer("deliver", {
    queueId: jobs.queueId,
    scriptName,
    deadLetterQueue: dead.queueName,
    // The Runtime sets a longer delay after each failure. This one is for a Runtime that stops
    // before it can, which would otherwise use up every retry at once.
    settings: { batchSize: 10, maxWaitTimeMs: 1000, maxRetries: jobRetries, retryDelay: 120 },
  });
  yield* Cloudflare.Queues.Consumer("bury", {
    queueId: dead.queueId,
    scriptName,
    // Cloudflare deletes what this cannot record, so keep trying for about 50 hours.
    settings: { batchSize: 10, maxWaitTimeMs: 1000, maxRetries: 100, retryDelay: 1800 },
  });
});
