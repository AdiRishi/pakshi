import * as Workers from "@distilled.cloud/cloudflare/workers";
import { observability } from "@repo/definition/hosting";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, ensure, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";
import { provision, removeResource } from "./provision.ts";

const permission = "Workers Scripts: Edit";

export const workerObservability = {
  enabled: observability.enabled,
  redactQueryString: observability.redact_query_string,
  logs: { enabled: observability.logs.enabled, invocationLogs: observability.logs.invocation_logs },
  traces: observability.traces,
};

const Worker = Schema.Struct({
  name: Schema.String,
  tags: Schema.Array(Schema.String),
  subdomain: Schema.Struct({
    url: Schema.optionalKey(Schema.String),
    enabled: Schema.optionalKey(Schema.Boolean),
    previewsEnabled: Schema.optionalKey(Schema.Boolean),
  }),
});
export type Worker = typeof Worker.Type;

const Module = Schema.Struct({
  name: Schema.String,
  content_type: Schema.String,
  content_base64: Schema.String,
}).pipe(Schema.encodeKeys({ content_type: "contentType", content_base64: "contentBase64" }));
export type Module = typeof Module.Type;

/** Cloudflare never shows the value of a secret, or the props of a service binding. */
const Binding = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  text: Schema.optionalKey(Schema.String),
  instance_name: Schema.optionalKey(Schema.String),
  class_name: Schema.optionalKey(Schema.String),
  /** Of a class of objects: where Cloudflare keeps them. */
  namespace_id: Schema.optionalKey(Schema.String),
}).pipe(
  Schema.encodeKeys({
    instance_name: "instanceName",
    class_name: "className",
    namespace_id: "namespaceId",
  }),
);

const Version = Schema.Struct({
  id: Schema.String,
  annotations: Schema.optionalKey(Schema.Struct({ workersTag: Schema.optionalKey(Schema.String) })),
  main_module: Schema.String,
  compatibility_date: Schema.String,
  compatibility_flags: Schema.optionalKey(Schema.Array(Schema.String)),
  bindings: Schema.optionalKey(Schema.Array(Binding)),
  modules: Schema.optionalKey(Schema.Array(Module)),
}).pipe(
  Schema.encodeKeys({
    main_module: "mainModule",
    compatibility_date: "compatibilityDate",
    compatibility_flags: "compatibilityFlags",
  }),
);
export type Version = typeof Version.Type;

export type NewBinding =
  /** Takes a binding from an earlier version, as it is there. */
  | { readonly type: "inherit"; readonly name: string; readonly version_id: string }
  | { readonly type: "secret_text"; readonly name: string; readonly text: Redacted.Redacted }
  | { readonly type: "plain_text"; readonly name: string; readonly text: string }
  | { readonly type: "json"; readonly name: string; readonly json: { readonly id: string } }
  | {
      readonly type: "service";
      readonly name: string;
      readonly service: string;
      readonly entrypoint?: string;
      readonly props?: { readonly [name: string]: string | number };
    }
  /** An object class of the Worker itself. */
  | {
      readonly type: "durable_object_namespace";
      readonly name: string;
      readonly class_name: string;
    }
  | { readonly type: "r2_bucket"; readonly name: string; readonly bucket_name: string }
  | { readonly type: "ai_search"; readonly name: string; readonly instance_name: string }
  | {
      readonly type: "workflow";
      readonly name: string;
      readonly workflow_name: string;
      readonly class_name: string;
    }
  | {
      readonly type: "ai" | "assets" | "browser" | "images" | "send_email" | "version_metadata";
      readonly name: string;
    };

export function bindingForUpload(binding: NewBinding) {
  const { name } = binding;
  switch (binding.type) {
    case "inherit":
      return { name, type: binding.type, versionId: binding.version_id };
    case "durable_object_namespace":
      return { name, type: binding.type, className: binding.class_name };
    case "r2_bucket":
      return { name, type: binding.type, bucketName: binding.bucket_name };
    case "ai_search":
      return { name, type: binding.type, instanceName: binding.instance_name };
    case "workflow":
      return {
        name,
        type: binding.type,
        workflowName: binding.workflow_name,
        className: binding.class_name,
      };
    default:
      return binding;
  }
}

export interface NewVersion {
  readonly main: string;
  readonly modules: readonly Module[];
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  readonly bindings: readonly NewBinding[];
  readonly assets: {
    /** What `uploadAssets` gave for the files. */
    readonly proof: Redacted.Redacted;
    /** The code answers every request, also one for a file. */
    readonly workerFirst: boolean;
  } | null;
  readonly tag: string;
  /** The classes of objects with a database that the code exports. Cloudflare makes what is missing. */
  readonly objects?: readonly string[];
}

export const findWorker = Effect.fn("findWorker")(function* (name: string) {
  const { id } = yield* Account;
  return yield* orNull(
    call({
      doing: `look for the Worker ${name}`,
      permission,
      operation: Workers.getWorker({ accountId: id, workerId: name }),
      answer: Worker,
    }),
  );
});

// The standard Worker provider also uploads code and switches versions.
type Shell = Resource<"Pakshi.Worker", { name: string; mark: string; workersDev: boolean }, Worker>;
const Shell = Resource<Shell>("Pakshi.Worker");

const checked = (worker: Worker, mark: string) =>
  worker.tags.includes(mark)
    ? Effect.succeed(worker)
    : Effect.fail(
        new CloudflareError({
          doing: `claim the Worker ${worker.name}`,
          status: 409,
          codes: [],
          detail: "The Worker belongs to another site.",
        }),
      );

const shellProvider = Provider.succeed(Shell, {
  read: Effect.fnUntraced(function* ({ olds: { name, mark } }) {
    const worker = yield* findWorker(name);
    return worker ? yield* checked(worker, mark) : undefined;
  }),
  reconcile: Effect.fnUntraced(function* ({ news: { name, mark, workersDev } }) {
    const { id } = yield* Account;
    const create = call({
      doing: `create the Worker ${name}`,
      permission,
      operation: Workers.createWorker({
        accountId: id,
        name,
        tags: [mark],
        subdomain: { enabled: workersDev, previewsEnabled: false },
        observability: workerObservability,
        logpush: false,
        tailConsumers: [],
      }),
      answer: Worker,
    });
    return yield* checked(yield* ensure(create, findWorker(name), 10040), mark);
  }),
  delete: Effect.fnUntraced(function* ({ output: { name } }) {
    const { id } = yield* Account;
    yield* orNull(
      call({
        // The site and Runtime are bound to each other, so neither can go first without force.
        doing: `delete the Worker ${name}`,
        permission,
        operation: Workers.deleteWorker({ accountId: id, workerId: name, force: true }),
        answer: Schema.Unknown,
      }),
    );
  }),
});

export const createWorker = (
  name: string,
  mark: string,
  { workersDev = true }: { readonly workersDev?: boolean } = {},
) =>
  provision({
    doing: `create the Worker ${name}`,
    permission,
    resource: Shell("Worker", { name, mark, workersDev }),
    provider: shellProvider,
  });

/** Also deletes its versions, its hostnames and its schedule. */
export const deleteWorker = (name: string, mark: string) =>
  removeResource({
    doing: `delete the Worker ${name}`,
    permission,
    resource: Shell("Worker", { name, mark, workersDev: true }),
    provider: shellProvider,
  });

/**
 * Uploads a version that gets no visitors yet. `live` gives it all of them at once, which Cloudflare
 * asks for when the version brings a class of objects that the Worker didn't have.
 */
export const uploadVersion = Effect.fn("uploadVersion")(function* (
  worker: string,
  { main, modules, compatibility, bindings, assets, tag, objects = [] }: NewVersion,
  { live, once }: { readonly live: boolean; readonly once?: true } = { live: false },
) {
  const { id } = yield* Account;
  return yield* call({
    doing: `accept a new version of ${worker}`,
    permission,
    operation: Workers.createVersion({
      accountId: id,
      workerId: worker,
      ...(live && { deploy: true }),
      mainModule: main,
      compatibilityDate: compatibility.date,
      compatibilityFlags: [...compatibility.flags],
      modules: modules.map(({ name, content_type, content_base64 }) => ({
        name,
        contentType: content_type,
        contentBase64: content_base64,
      })),
      bindings: bindings.map(bindingForUpload),
      annotations: { workersTag: tag },
      ...(objects.length > 0 && {
        exports: Object.fromEntries(
          objects.map((name) => [name, { type: "durable-object", storage: "sqlite" }]),
        ),
      }),
      ...(assets && {
        assets: { jwt: assets.proof, config: { runWorkerFirst: assets.workerFirst } },
      }),
    }),
    ...(once && { once }),
    answer: Version,
  });
});

export const readVersion = Effect.fn("readVersion")(function* (
  worker: string,
  version: string,
  { withCode }: { readonly withCode: boolean } = { withCode: false },
) {
  const { id } = yield* Account;
  return yield* call({
    doing: `show a version of ${worker}`,
    permission,
    operation: Workers.getVersion({
      accountId: id,
      workerId: worker,
      versionId: version,
      ...(withCode && { include: "modules" }),
    }),
    answer: Version,
  });
});

/** The latest hundred, newest first. Cloudflare can't bring back an older one. */
export const listVersions = Effect.fn("listVersions")(function* (worker: string) {
  const { id } = yield* Account;
  return yield* call({
    doing: `list the versions of ${worker}`,
    permission,
    operation: Effect.map(
      Workers.listVersions({ accountId: id, workerId: worker, perPage: 100 }),
      (page) => page.result,
    ),
    answer: Schema.Array(Version),
  });
});

const Share = Schema.Struct({ versionId: Schema.String, percentage: Schema.Finite });

export const listDeployments = Effect.fn("listDeployments")(function* (worker: string) {
  const { id } = yield* Account;
  const { deployments } = yield* call({
    doing: `show what is live on ${worker}`,
    permission,
    operation: Workers.listDeployments({ accountId: id, scriptName: worker, perPage: 100 }),
    answer: Schema.Struct({
      deployments: Schema.Array(Schema.Struct({ versions: Schema.Array(Share) })),
    }),
  });
  return deployments;
});

/**
 * The IDs of the versions that visitors got, newest first. The first one is live, and a Worker
 * without code has none.
 */
export const listLiveVersions = Effect.fn("listLiveVersions")(function* (worker: string) {
  const deployments = yield* listDeployments(worker);
  return deployments.flatMap(
    ({ versions }) => versions.toSorted((a, b) => b.percentage - a.percentage)[0]?.versionId ?? [],
  );
});

/**
 * An object may finish what it does for this many seconds before it starts again with new code. One
 * that never rests would keep its old code for up to five minutes by default.
 */
export const codeUpdate = { mode: "deferred", maxDelay: 30 };

/**
 * Gives all visitors one version. `candidate` gets none, and answers the requests that name it with
 * `versionHeader`.
 */
export const deployVersion = Effect.fn("deployVersion")(function* (
  worker: string,
  live: string,
  { candidate, once }: { readonly candidate?: string; readonly once?: true } = {},
) {
  const { id } = yield* Account;
  yield* call({
    doing: `switch ${worker} to another version`,
    ...(once && { once }),
    permission,
    operation: Workers.createDeployment({
      accountId: id,
      scriptName: worker,
      strategy: "percentage",
      versions: [
        { versionId: live, percentage: 100 },
        ...(candidate === undefined ? [] : [{ versionId: candidate, percentage: 0 }]),
      ],
      codeUpdateStrategy: codeUpdate,
    }),
    answer: Schema.Unknown,
  });
});

/** Cloudflare ignores it for a few seconds after a switch, and then some of its servers still do. */
export const versionHeader = (worker: string, version: string) => ({
  "Cloudflare-Workers-Version-Overrides": `${worker}="${version}"`,
});

/** The address that Cloudflare gives a Worker of this account by itself. */
export const workersAddress = Effect.fn("workersAddress")(function* (worker: string) {
  const { id } = yield* Account;
  const { subdomain } = yield* call({
    doing: "read the account's address under workers.dev",
    permission,
    operation: Workers.getSubdomain({ accountId: id }),
    answer: Schema.Struct({ subdomain: Schema.String }),
  });
  return `https://${worker}.${subdomain}.workers.dev`;
});
