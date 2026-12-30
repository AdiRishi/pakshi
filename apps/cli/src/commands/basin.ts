import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Account, AccountId, Cloudflare, Credentials, SiteName } from "@repo/deploy";
import { findBucket } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { basinNames, type Installation, type operations, Outcome } from "../basin.ts";
import { settings } from "../host/account.ts";
import { InstallationName } from "../hosted-workers.ts";
import type { Answer } from "../output.ts";
import { SignInLayer } from "../sign-in.ts";

class BasinError extends Schema.TaggedError<BasinError, { readonly brand: unique symbol }>(
  "@pakshi/cli/BasinError",
)("BasinError", { message: Schema.String }) {}

const permissions =
  "Allow Workers Scripts, Secrets Store, Workers R2 Storage and Pipelines editing. Reading state uses a temporary Worker preview.";
const costs =
  "Requires Workers Paid. Workers, Durable Objects, Secrets Store, R2 and Basin usage can incur charges.";
const errors = {
  occupied:
    "A bucket or stream with this name already exists. Pakshi cannot verify ownership and will not take it over.",
  unsafe:
    "The plan would replace a resource or touch resources outside this installation. Check its state before continuing.",
  notEmpty:
    "The bucket still contains data. Pakshi won't empty it. Preserve the data before retrying.",
  failed: `Pakshi couldn't finish. ${permissions} Check the installation and run the command again to resume.`,
};

const { PATH, SystemRoot } = process.env;
const run = Effect.fnUntraced(function* (request: Installation) {
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const token = yield* (yield* Credentials).token;
  // The provider reads .env, writes credentials, and logs directly to the terminal.
  const result = yield* Effect.tryPromise({
    try: async (signal) => {
      const installer = fileURLToPath(import.meta.resolve("#basin-installer"));
      await promisify(execFile)(process.execPath, [installer, JSON.stringify(request)], {
        cwd: home,
        signal,
        env: {
          PATH,
          SystemRoot,
          HOME: home,
          ALCHEMY_HOME: home,
          CI: "true",
          CLOUDFLARE_ACCOUNT_ID: request.account,
          CLOUDFLARE_API_TOKEN: Redacted.value(token),
        },
      });
      return readFile(join(home, "outcome.json"), "utf8");
    },
    catch: () => new BasinError({ message: errors.failed }),
  });
  return yield* Schema.decodeEffect(Schema.fromJsonString(Outcome))(result).pipe(
    Effect.mapError(() => new BasinError({ message: errors.failed })),
  );
}, Effect.scoped);

interface Input {
  readonly operation: (typeof operations)[number];
  readonly account: string;
  readonly host: string | null;
  readonly site: string | null;
  readonly confirm: string | null;
}

// The state Worker protocol shipped with @alchemy.run/cloudflare 2.0.0-beta.88.
const protocol = 9;
const inspect = Effect.fnUntraced(function* (
  worker: string,
  bucket: string,
  operation: Input["operation"],
) {
  const bindings = yield* settings(worker);
  if (!bindings) {
    if (operation === "upgrade" || operation === "destroy")
      return yield* new BasinError({
        message: `There is no state Worker ${worker}. Pakshi won't create it or change Basin resources.`,
      });
    if (yield* findBucket(bucket))
      return yield* new BasinError({
        message: `${bucket} is already in use. Pakshi won't take it over.`,
      });
    return "create" as const;
  }
  const version = Number(bindings.get("ALCHEMY_STATE_STORE_VERSION")?.text);
  if (
    bindings.get("ALCHEMY_STACK_NAME")?.text !== "CloudflareStateStore" ||
    bindings.get("ALCHEMY_STAGE")?.text !== worker ||
    bindings.get("ALCHEMY_CLOUDFLARE_ACCOUNT_ID")?.text !== (yield* Account).id ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return yield* new BasinError({
      message: `${worker} is already in use. Pakshi won't change it.`,
    });
  if (version > protocol)
    return yield* new BasinError({
      message: `${worker} uses a newer state format. Update @pakshi/cli before continuing.`,
    });
  return version < protocol ? ("upgrade" as const) : ("keep" as const);
});

const access = Cloudflare.layer.pipe(
  Layer.provideMerge(SignInLayer),
  Layer.provide(FetchHttpClient.layer),
);

export const basin = Effect.fnUntraced(function* ({
  operation,
  account,
  host,
  site,
  confirm,
}: Input) {
  if (!Schema.is(AccountId)(account))
    return yield* new BasinError({ message: "Give --account the Cloudflare account ID." });
  const kind = host !== null ? "host" : "site";
  const name = host ?? site;
  if (
    !name ||
    (host !== null && site !== null) ||
    !Schema.is(kind === "host" ? InstallationName : SiteName)(name)
  )
    return yield* new BasinError({
      message: "Give either --host the installation name or --site the standalone site name.",
    });
  const { worker, bucket, stream } = basinNames(kind, name);
  const confirmed = confirm !== null;
  if (confirmed && (operation === "plan" || confirm !== worker))
    return yield* new BasinError({
      message:
        "Run the command without --confirm to preview the installation and check its state Worker name.",
    });

  const target = `--account ${account} --${kind} ${name}`;
  const state = yield* inspect(worker, bucket, operation).pipe(
    Effect.provideService(Account, { id: account }),
    Effect.catchTag(
      "CloudflareError",
      (error) =>
        new BasinError({
          message: `Cloudflare couldn't ${error.doing}. Check access to account ${account} and try again.`,
        }),
    ),
  );
  if (state === "upgrade" && operation !== "upgrade")
    return yield* new BasinError({
      message: `Run pakshi basin upgrade ${target} to review the state upgrade for ${worker}.`,
    });

  let result: Outcome;
  if (state === "create" && !confirmed) result = { bucket: "create", stream: "create" };
  else if (operation === "upgrade" && (!confirmed || state === "keep"))
    result = { bucket: "noop", stream: "noop" };
  else {
    const action =
      operation === "destroy" && !confirmed
        ? "preview-destroy"
        : !confirmed
          ? "plan"
          : state === "create"
            ? "install"
            : operation;
    result = yield* run({ account, kind, name, action });
  }
  if ("error" in result)
    return yield* new BasinError({ message: `${worker}: ${errors[result.error]}` });
  const command = `pakshi basin ${operation === "plan" ? "apply" : operation} ${target} --confirm ${worker}`;
  const details =
    operation === "destroy"
      ? "Deleting a stream discards buffered events. Pakshi keeps the state Worker and its secrets and never empties a bucket."
      : operation === "upgrade"
        ? "State maintenance leaves the bucket and stream unchanged."
        : "Only Worker bindings can ingest events. This does not connect sites or enable reporting.";
  const verbs = confirmed
    ? {
        noop: "No change to",
        keep: "Kept",
        create: "Created",
        update: "Updated",
        upgrade: "Upgraded",
        delete: "Deleted",
      }
    : {
        noop: "No change to",
        keep: "Keep",
        create: "Create",
        update: "Update",
        upgrade: "Upgrade",
        delete: "Delete",
      };
  return {
    text: [
      `${confirmed ? "Completed for" : "Preview for"} ${kind} ${name} in Cloudflare account ${account}.`,
      `${verbs[state]} state Worker ${worker} with a Durable Object and two named secrets.`,
      `${verbs[result.bucket]} R2 bucket ${bucket}. ${verbs[result.stream]} Basin stream ${stream}.`,
      details,
      permissions,
      costs,
      ...(!confirmed ? [`To proceed, run \`${command}\`.`] : []),
    ].join("\n"),
    data: {
      account,
      kind,
      name,
      operation,
      confirmed,
      worker,
      state,
      bucket,
      stream,
      changes: result,
      details,
      permissions,
      costs,
      ...(!confirmed && { command }),
    },
  } satisfies Answer;
}, Effect.provide(access));
