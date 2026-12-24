import { resolve } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { deadLetterQueue, jobQueue, jobRetries } from "@repo/jobs";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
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

interface Target {
  readonly accountId: string;
  readonly name: string;
  readonly stateDirectory: string;
}

class UnsafeProvision extends Data.TaggedError("UnsafeProvision")<{ message: string }> {}

const parseAccountId = Schema.decodeUnknownSync(
  Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u)),
);
const parseName = Schema.decodeUnknownSync(
  Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/u)),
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

function context(target: Target) {
  return {
    dotAlchemy: resolve(target.stateDirectory, "alchemy", parseAccountId(target.accountId)),
    adopt: false,
    dev: false,
  };
}

function deploy<A>(
  target: Target,
  stage: "control" | "environment" | "queues",
  resources: Effect.Effect<A, never, Cloudflare.Providers>,
) {
  const stack = Alchemy.Stack(
    parseName(target.name),
    {
      providers: Cloudflare.providers(),
      state: Alchemy.localState(),
      secrets: [Alchemy.Secrets.ProcessEnv(), accountConfig(target.accountId)],
    },
    credentials(target.accountId).pipe(
      Effect.orDie,
      Effect.andThen(resources),
      Alchemy.RemovalPolicy.protect(),
    ),
  );

  return Effect.gen(function* () {
    const plan = yield* Alchemist.plan({ stack, stage, operation: "deploy" });
    // Cloudflare providers treat matching names as owned even when adoption is disabled.
    if (plan.summary.adopted > 0) {
      return yield* new UnsafeProvision({
        message: "Refusing to adopt existing Cloudflare resources.",
      });
    }
    return yield* Alchemist.apply(plan);
  }).pipe(
    Effect.provide(Alchemist.layer()),
    Effect.provideService(Alchemy.AlchemyContext, context(target)),
    Effect.provideService(MinimumLogLevel, "Warning"),
    Effect.scoped,
    Effect.runPromise,
  );
}

export function provisionDatabase(target: Target) {
  return deploy(
    target,
    "environment",
    Effect.gen(function* () {
      const database = yield* Cloudflare.D1.Database("db");
      return { databaseId: database.databaseId, databaseName: database.databaseName };
    }),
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

/** Holds one message each minute for every project. The next one replaces a check that failed. */
const checks = (name: string) =>
  Cloudflare.Queues.Queue("checks", { name: name + "-checks", messageRetentionPeriod: 300 });

export function provisionChecks(target: Target) {
  return deploy(
    target,
    "queues",
    Effect.map(checks(target.name), ({ queueName }) => ({ queueName })),
  );
}

export function attachChecks(target: Target, scriptName: string) {
  return deploy(
    target,
    "queues",
    Effect.gen(function* () {
      const { queueId } = yield* checks(target.name);
      yield* Cloudflare.Queues.Consumer("check", {
        queueId,
        scriptName,
        settings: { batchSize: 100, maxWaitTimeMs: 1000, maxRetries: 0 },
      });
    }),
  );
}

export function provisionControl(target: Target) {
  return deploy(
    target,
    "control",
    Effect.gen(function* () {
      const bucket = yield* Cloudflare.R2.Bucket("builds");
      const workflowCode = yield* Cloudflare.R2.Bucket("workflows", { publicAccess: false });
      const sites = yield* Cloudflare.WorkersForPlatforms.DispatchNamespace("sites");
      const runtimes = yield* Cloudflare.WorkersForPlatforms.DispatchNamespace("runtimes");
      return {
        bucketName: bucket.bucketName,
        workflowCode: workflowCode.bucketName,
        sites: sites.name,
        runtimes: runtimes.name,
      };
    }),
  );
}
