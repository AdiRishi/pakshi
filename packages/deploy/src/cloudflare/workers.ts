import { observability } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call, ensure, orNull } from "./client.ts";

const permission = "Workers Scripts: Edit";

const Worker = Schema.Struct({
  name: Schema.String,
  tags: Schema.Array(Schema.String),
  subdomain: Schema.Struct({
    url: Schema.optionalKey(Schema.String),
    enabled: Schema.optionalKey(Schema.Boolean),
    previews_enabled: Schema.optionalKey(Schema.Boolean),
  }),
});
export type Worker = typeof Worker.Type;

const Module = Schema.Struct({
  name: Schema.String,
  content_type: Schema.String,
  content_base64: Schema.String,
});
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
});

const Version = Schema.Struct({
  id: Schema.String,
  annotations: Schema.optionalKey(
    Schema.Struct({ "workers/tag": Schema.optionalKey(Schema.String) }),
  ),
  main_module: Schema.String,
  compatibility_date: Schema.String,
  compatibility_flags: Schema.optionalKey(Schema.Array(Schema.String)),
  bindings: Schema.optionalKey(Schema.Array(Binding)),
  modules: Schema.optionalKey(Schema.Array(Module)),
});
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
      method: "GET",
      path: at`/accounts/${id}/workers/workers/${name}`,
      answer: Worker,
    }),
  );
});

export const createWorker = Effect.fn("createWorker")(function* (
  name: string,
  mark: string,
  { workersDev = true }: { readonly workersDev?: boolean } = {},
) {
  const { id } = yield* Account;
  const create = call({
    doing: `create the Worker ${name}`,
    permission,
    method: "POST",
    path: at`/accounts/${id}/workers/workers`,
    body: {
      name,
      tags: [mark],
      subdomain: { enabled: workersDev, previews_enabled: false },
      observability,
    },
    answer: Worker,
  });
  return yield* ensure(create, findWorker(name), 10040);
});

/** Also deletes its versions, its hostnames and its schedule. */
export const deleteWorker = Effect.fn("deleteWorker")(function* (name: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the Worker ${name}`,
      permission,
      method: "DELETE",
      path: at`/accounts/${id}/workers/workers/${name}`,
      // The site and its Runtime are bound to each other, so neither can go first without this.
      query: { force: "true" },
      answer: Schema.Unknown,
    }),
  );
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
    method: "POST",
    path: at`/accounts/${id}/workers/workers/${worker}/versions`,
    ...(once && { once }),
    ...(live && { query: { deploy: "true" } }),
    body: {
      main_module: main,
      compatibility_date: compatibility.date,
      compatibility_flags: [...compatibility.flags],
      modules: modules.map((module) => ({ ...module })),
      bindings: bindings.map((binding) =>
        binding.type === "secret_text"
          ? { ...binding, text: Redacted.value(binding.text) }
          : binding,
      ),
      annotations: { "workers/tag": tag },
      ...(objects.length > 0 && {
        exports: Object.fromEntries(
          objects.map((name) => [name, { type: "durable-object", storage: "sqlite" }]),
        ),
      }),
      ...(assets && {
        assets: {
          jwt: Redacted.value(assets.proof),
          config: { run_worker_first: assets.workerFirst },
        },
      }),
    },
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
    method: "GET",
    path: at`/accounts/${id}/workers/workers/${worker}/versions/${version}`,
    ...(withCode && { query: { include: "modules" } }),
    answer: Version,
  });
});

/** The latest hundred, newest first. Cloudflare can't bring back an older one. */
export const listVersions = Effect.fn("listVersions")(function* (worker: string) {
  const { id } = yield* Account;
  return yield* call({
    doing: `list the versions of ${worker}`,
    permission,
    method: "GET",
    path: at`/accounts/${id}/workers/workers/${worker}/versions`,
    query: { per_page: "100" },
    answer: Schema.Array(Version),
  });
});

const Share = Schema.Struct({ version_id: Schema.String, percentage: Schema.Finite });

export const listDeployments = Effect.fn("listDeployments")(function* (worker: string) {
  const { id } = yield* Account;
  const { deployments } = yield* call({
    doing: `show what is live on ${worker}`,
    permission,
    method: "GET",
    path: at`/accounts/${id}/workers/scripts/${worker}/deployments`,
    query: { per_page: "100" },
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
    ({ versions }) => versions.toSorted((a, b) => b.percentage - a.percentage)[0]?.version_id ?? [],
  );
});

/**
 * An object may finish what it does for this many seconds before it starts again with new code. One
 * that never rests would keep its old code for up to five minutes by default.
 */
export const codeUpdate = { mode: "deferred", max_delay: 30 };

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
    method: "POST",
    path: at`/accounts/${id}/workers/scripts/${worker}/deployments`,
    body: {
      strategy: "percentage",
      versions: [
        { version_id: live, percentage: 100 },
        ...(candidate === undefined ? [] : [{ version_id: candidate, percentage: 0 }]),
      ],
      code_update_strategy: codeUpdate,
    },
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
    method: "GET",
    path: at`/accounts/${id}/workers/subdomain`,
    answer: Schema.Struct({ subdomain: Schema.String }),
  });
  return `https://${worker}.${subdomain}.workers.dev`;
});
