import { resolve } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { deadLetterQueue } from "@repo/jobs";
import { hasFormFiles, type RuntimeConfig } from "@repo/module-plan";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import { makeLocalState } from "alchemy/State";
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

function accountConfig(accountId: string) {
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

const bucketNames = {
  media: "assets",
  "form-files": "uploads",
} as const;
type BucketStage = keyof typeof bucketNames;

export function installedStorage(target: Target, config: RuntimeConfig) {
  const stack = parseName(target.name);
  return Effect.gen(function* () {
    const state = yield* makeLocalState();
    const { databaseId } = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ databaseId: Schema.NonEmptyString }),
    )(yield* state.getOutput({ stack, stage: "environment" }));
    const bucket = Effect.fnUntraced(function* (stage: BucketStage) {
      return yield* Schema.decodeUnknownEffect(Schema.NonEmptyString)(
        yield* state.getOutput({ stack, stage }),
      );
    });
    return {
      databaseId,
      ...(config.media && { mediaBucketName: yield* bucket("media") }),
      ...(hasFormFiles(config) && { formFilesBucketName: yield* bucket("form-files") }),
    };
  }).pipe(
    Effect.provideService(Alchemy.AlchemyContext, context(target)),
    Effect.provide(PlatformServices),
    Effect.runPromise,
  );
}

function deploy<A>(
  target: Target,
  stage: "control" | "environment" | "queues" | BucketStage,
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

export async function provisionBuckets(target: Target, config: RuntimeConfig) {
  function provision(stage: BucketStage) {
    return deploy(
      target,
      stage,
      Effect.gen(function* () {
        const bucket = yield* Cloudflare.R2.Bucket(bucketNames[stage], {
          publicAccess: false,
        });
        return bucket.bucketName;
      }),
    );
  }
  return {
    ...(config.media && { mediaBucketName: await provision("media") }),
    ...(hasFormFiles(config) && { formFilesBucketName: await provision("form-files") }),
  };
}

const queues = Effect.fnUntraced(function* (queueName: string) {
  const queue = yield* Cloudflare.Queues.Queue("jobs", { name: queueName });
  const dead = yield* Cloudflare.Queues.Queue("dead-jobs", { name: deadLetterQueue(queueName) });
  return { queueId: queue.queueId, deadLetterQueueId: dead.queueId };
});

/** Creates the queue for background jobs and the one that collects what never succeeded. */
export function provisionQueues(target: Target) {
  const queueName = target.name + "-jobs";
  return deploy(target, "queues", Effect.as(queues(queueName), { queueName }));
}

/** Delivers jobs to a Worker that is already live. */
export function attachQueues(target: Target, scriptName: string) {
  const queueName = target.name + "-jobs";
  return deploy(
    target,
    "queues",
    Effect.gen(function* () {
      const { queueId, deadLetterQueueId } = yield* queues(queueName);
      yield* Cloudflare.Queues.Consumer("deliver", {
        queueId,
        scriptName,
        deadLetterQueue: deadLetterQueue(queueName),
        // A failing provider gets about 20 minutes to recover before staff see the job.
        settings: { batchSize: 10, maxWaitTimeMs: 1000, maxRetries: 10, retryDelay: 120 },
      });
      yield* Cloudflare.Queues.Consumer("bury", {
        queueId: deadLetterQueueId,
        scriptName,
        // Cloudflare deletes what this cannot record, so keep trying for about 50 hours.
        settings: { batchSize: 10, maxWaitTimeMs: 1000, maxRetries: 100, retryDelay: 1800 },
      });
      return { queueName };
    }),
  );
}

const namespaces = Effect.fnUntraced(function* (stage: "production" | "preview") {
  const sites = yield* Cloudflare.WorkersForPlatforms.DispatchNamespace(`${stage}-sites`);
  const runtimes = yield* Cloudflare.WorkersForPlatforms.DispatchNamespace(`${stage}-runtimes`);
  return { sites: sites.name, runtimes: runtimes.name };
});

export function provisionControl(target: Target) {
  return deploy(
    target,
    "control",
    Effect.gen(function* () {
      const bucket = yield* Cloudflare.R2.Bucket("builds");
      // Alchemy replaces all lifecycle rules on a bucket it updates.
      const tickets = yield* Cloudflare.R2.Bucket("draft-previews", {
        lifecycleRules: [
          {
            id: "expire-preview-tickets",
            prefix: "draft-previews/",
            deleteObjectsTransition: { condition: { type: "Age", maxAge: 24 * 60 * 60 } },
          },
        ],
      });
      const productionCode = yield* Cloudflare.R2.Bucket("production-workflows", {
        publicAccess: false,
      });
      const previewCode = yield* Cloudflare.R2.Bucket("preview-workflows", { publicAccess: false });
      const production = yield* namespaces("production");
      const preview = yield* namespaces("preview");
      return {
        bucketName: bucket.bucketName,
        ticketBucketName: tickets.bucketName,
        workflowCode: { production: productionCode.bucketName, preview: previewCode.bucketName },
        production,
        preview,
      };
    }),
  );
}
