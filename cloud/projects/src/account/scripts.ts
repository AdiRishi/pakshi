import * as Dispatch from "@distilled.cloud/cloudflare/workers-for-platforms";
import { workerObservability } from "@repo/definition/hosting";
import {
  Account,
  type ApiCall,
  bindingForUpload,
  call,
  Cloudflare,
  codeUpdate,
  type NewBinding,
  orNull,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

const permission = "Workers Scripts: Edit";

/** A Worker in a dispatch namespace. */
export interface Script {
  readonly namespace: string;
  readonly name: string;
}
const target = (accountId: string, script: Script) => ({
  accountId,
  dispatchNamespace: script.namespace,
  scriptName: script.name,
});

interface NewModule {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export interface NewScript {
  readonly main: string;
  readonly modules: readonly NewModule[];
  readonly compatibility: { readonly date: string; readonly flags: readonly string[] };
  readonly bindings: readonly NewBinding[];
  readonly assets?: {
    /** What `uploadAssets` gave for the files. */
    readonly proof: Redacted.Redacted;
    /** The code answers every request, also one for a file. */
    readonly workerFirst: boolean;
    /** A site's `_headers` and `_redirects`. */
    readonly rules: { readonly [file: string]: string };
  };
  readonly tags: readonly string[];
  /** The classes of Durable Objects with SQLite that the code exports. */
  readonly objects?: readonly string[];
}

const Found = Schema.Struct({
  id: Schema.String,
  tags: Schema.NullishOr(Schema.Array(Schema.String)),
  migrationTag: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** Cloudflare makes a class once, and names the script's state after that. */
const withObjects = "objects";

/** Cloudflare refuses a change of a script while it still works on another one, such as a secret. */
export const scriptBusy = 11024;

const change = <A>(request: ApiCall<A>) =>
  call(request).pipe(
    Effect.retry({
      while: (error) => error._tag === "CloudflareError" && error.codes.includes(scriptBusy),
      times: 8,
      schedule: Schedule.exponential("250 millis").pipe(Schedule.jittered),
    }),
  );

const find = Effect.fnUntraced(function* (script: Script) {
  const { id } = yield* Account;
  const found = yield* call({
    doing: `look for ${script.name}`,
    permission,
    operation: Dispatch.getDispatchNamespaceScript(target(id, script)),
    answer: Schema.Struct({ script: Schema.NullOr(Found) }),
  });
  return found.script;
});

/** Whether a script has its objects. One from before the databases moved into them has none. */
export const hasObjects = Effect.fn("hasObjects")(function* (script: Script) {
  return (yield* find(script))?.migrationTag === withObjects;
});

/** The tags of a script, or `null` if there is none. */
export const findTags = Effect.fn("findTags")(function* (script: Script) {
  const found = yield* find(script);
  return found && (found.tags ?? []);
});

/**
 * Uploads a script in place of the one with its name. For some seconds a few of Cloudflare's servers
 * still answer with the old one, and no request fails. Secrets that somebody set before stay, and so
 * does the data of its objects.
 */
export const uploadScript = Effect.fn("uploadScript")(function* (
  script: Script,
  { main, modules, compatibility, bindings, assets, tags, objects = [] }: NewScript,
  mode: "deploy" | "restore" | "switch" = "deploy",
) {
  const { id } = yield* Account;
  // Cloudflare refuses a class that the script has already, so only the first upload names it.
  const before =
    mode === "deploy" && objects.length ? (yield* find(script))?.migrationTag : withObjects;
  const metadata: Dispatch.PutDispatchNamespaceScriptMetadata = {
    ...(before !== withObjects && {
      migrations: {
        newTag: withObjects,
        newSqliteClasses: [...objects],
        ...(before && { oldTag: before }),
      },
    }),
    mainModule: main,
    compatibilityDate: compatibility.date,
    compatibilityFlags: [...compatibility.flags],
    keepBindings: ["secret_text"],
    bindings: bindings.map(bindingForUpload),
    observability: workerObservability,
    // Cloudflare's guides only have it for a deployment, and a namespace has none. An upload took it on
    // 26 Dec 2026: without it, an object that never rested kept its old code for up to five minutes.
    ...(objects.length > 0 && { codeUpdateStrategy: codeUpdate }),
    tags: [...tags],
    ...(assets && {
      assets: {
        jwt: Redacted.value(assets.proof),
        config: { runWorkerFirst: assets.workerFirst, ...assets.rules },
      },
    }),
  };
  // A module named metadata must never be able to choose its own bindings.
  const files = modules
    .filter(({ name }) => name !== "metadata")
    .map(({ name, type, bytes }) => new File([new Uint8Array(bytes)], name, { type }));
  const request: ApiCall<unknown> = {
    doing: `accept a new version of ${script.name}`,
    permission,
    operation: Dispatch.updateDispatchNamespaceScript({ ...target(id, script), metadata, files }),
    answer: Schema.Unknown,
  };
  // A delayed retry could overwrite a newer deployment.
  if (mode === "restore")
    yield* call({ ...request, once: true }).pipe(Effect.timeout("60 seconds"));
  else if (mode === "switch") yield* call({ ...request, once: true });
  else yield* change(request);
});

export const deleteScript = Effect.fn("deleteScript")(function* (script: Script) {
  const { id } = yield* Account;
  yield* orNull(
    change({
      doing: `delete ${script.name}`,
      permission,
      operation: Dispatch.deleteDispatchNamespaceScript({ ...target(id, script), force: true }),
      answer: Schema.Unknown,
    }),
  );
});

/** The names of a script's secrets. Cloudflare never shows their values. */
export const listSecretNames = Effect.fn("listSecretNames")(function* (script: Script) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `list the secrets of ${script.name}`,
      permission,
      operation: Effect.map(
        Dispatch.listDispatchNamespaceScriptSecrets(target(id, script)),
        (page) => page.result,
      ),
      answer: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  );
  return found?.map(({ name }) => name) ?? [];
});

/** Where Cloudflare keeps the objects of a class that a script has, or `null`. */
export const findObjectNamespace = Effect.fn("findObjectNamespace")(function* (
  script: Script,
  className: string,
) {
  const { id } = yield* Account;
  const bindings = yield* orNull(
    call({
      doing: `look at what ${script.name} is bound to`,
      permission,
      operation: Effect.map(
        Dispatch.getDispatchNamespaceScriptBinding(target(id, script)),
        (page) => page.result,
      ),
      answer: Schema.Array(
        Schema.Struct({
          className: Schema.optionalKey(Schema.String),
          namespaceId: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  );
  return bindings?.find((binding) => binding.className === className)?.namespaceId ?? null;
});

/** The script has it at once, and an upload keeps it. */
export const putSecret = Effect.fn("putSecret")(function* (
  script: Script,
  name: string,
  value: Redacted.Redacted,
) {
  const { id } = yield* Account;
  yield* change({
    doing: `keep the secret ${name} of ${script.name}`,
    permission,
    operation: Dispatch.updateDispatchNamespaceScriptSecret({
      ...target(id, script),
      name,
      text: value,
      type: "secret_text",
    }),
    answer: Schema.Unknown,
  });
});

/** The script no longer has it at once. */
export const deleteSecret = Effect.fn("deleteSecret")(function* (script: Script, name: string) {
  const { id } = yield* Account;
  yield* orNull(
    change({
      doing: `delete the secret ${name} of ${script.name}`,
      permission,
      operation: Dispatch.deleteDispatchNamespaceScriptSecret({
        ...target(id, script),
        secretName: name,
      }),
      answer: Schema.Unknown,
    }),
  );
});

/** All scripts of a namespace, with their tags. */
export const listScripts = Effect.fn("listScripts")(function* (namespace: string) {
  const { id } = yield* Account;
  const { list } = yield* Cloudflare;
  const found = yield* list({
    doing: `list the Workers in ${namespace}`,
    permission,
    operation: (cursor) =>
      Dispatch.listDispatchNamespaceScripts({
        accountId: id,
        dispatchNamespace: namespace,
        cursor,
      }),
    answer: Schema.Array(Found),
  });
  return found.map(({ id: name, tags }) => ({ name, tags: tags ?? [] }));
});
