import { Account } from "@repo/deploy";
import { findBucket } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { basinNames, BasinChanges, BasinRecovery, type operations } from "../infra/contract.ts";
import { runStack } from "../infra/run.ts";
import type { Answer } from "../output.ts";
import { access, installation, type TargetFlags } from "./infrastructure.ts";
import { pruneVisits } from "./prune-visits.ts";

class BasinError extends Schema.TaggedError<BasinError, { readonly brand: unique symbol }>(
  "@pakshi/cli/BasinError",
)("BasinError", { message: Schema.String }) {}

const permissions =
  "Allow Workers Scripts, Secrets Store, Workers R2 Storage, Basin Catalog and Pipelines editing. Reading state uses a temporary Worker preview.";
const costs =
  "Requires Workers Paid. Workers, Durable Objects, Secrets Store, R2, ingestion, catalog maintenance and SQL scans can incur charges.";
const errors = {
  credentials:
    "Supply separate PAKSHI_BASIN_SINK_TOKEN and PAKSHI_BASIN_READ_TOKEN credentials. Neither can be the deployment token.",
  occupied:
    "A resource with this name already exists. Pakshi cannot verify ownership. After an interrupted create, check the Cloudflare audit log and preview with --recover catalog=ID, stream=ID, sink=ID or pipeline=ID for each verified resource.",
  unsafe:
    "Pakshi could not verify the private resources or would have to replace them. Check installation state and Cloudflare settings. Finish interrupted creates before teardown.",
  notEmpty:
    "The bucket still contains data. Pakshi won't empty it. Preserve the data before retrying.",
  failed: `Pakshi couldn't finish. ${permissions} Check the installation and run the command again to resume.`,
};

export const basin = Effect.fnUntraced(function* (
  flags: TargetFlags & {
    readonly operation: (typeof operations)[number];
    readonly recover: readonly string[];
    readonly retireScope: string | null;
  },
) {
  const { operation } = flags;
  if (flags.retireScope !== null && operation !== "prune")
    return yield* new BasinError({ message: "Use --retire-scope only with basin prune." });
  const selected = yield* installation(flags, operation === "plan");
  const { account, kind, name, worker, confirmed, state, target } = selected;
  const { bucket, stream, reports, catalog, sink, pipeline, legacy } = basinNames(kind, name);
  const recovered = Schema.decodeUnknownOption(BasinRecovery)(
    Object.fromEntries(flags.recover.map((value) => value.split("="))),
  );
  if (
    Option.isNone(recovered) ||
    (flags.recover.length &&
      (state !== "keep" ||
        (operation !== "plan" && operation !== "apply") ||
        flags.recover.length !== Object.keys(recovered.value).length ||
        flags.recover.some((value) => !/^[a-z]+=[A-Za-z0-9_-]+$/.test(value))))
  )
    return yield* new BasinError({
      message:
        "Use --recover only with plan or apply on an existing installation. Supply each verified catalog=ID, stream=ID, sink=ID or pipeline=ID once.",
    });
  const recover = recovered.value;
  if (state === "create") {
    if (operation === "destroy" || operation === "prune")
      return yield* new BasinError({
        message: `There is no state Worker ${worker}. Pakshi won't create it or change Basin resources.`,
      });
    if (yield* findBucket(bucket).pipe(Effect.provideService(Account, { id: account })))
      return yield* new BasinError({
        message: `${bucket} is already in use. Pakshi won't take it over.`,
      });
  }
  if (state === "upgrade")
    return yield* new BasinError({
      message: `Run npx @pakshi/cli infra upgrade ${target} to review the state upgrade for ${worker}.`,
    });

  if (operation === "prune") {
    const checked = yield* runStack(
      { stack: "basin", account, kind, name, action: "prune" },
      BasinChanges,
    );
    if ("error" in checked)
      return yield* new BasinError({ message: `${worker}: ${errors[checked.error]}` });
    return yield* pruneVisits(selected, bucket, flags.retireScope);
  }
  let result: typeof BasinChanges.Type;
  if (state === "create" && !confirmed)
    result = {
      bucket: "create",
      stream: "create",
      catalog: "create",
      sink: "create",
      pipeline: "create",
      reports: "create",
    };
  else {
    const action =
      operation === "destroy" && !confirmed
        ? "preview-destroy"
        : !confirmed
          ? "plan"
          : state === "create"
            ? "install"
            : operation;
    const response = yield* runStack(
      { stack: "basin", account, kind, name, action, recover },
      BasinChanges,
    );
    if ("error" in response)
      return yield* new BasinError({ message: `${worker}: ${errors[response.error]}` });
    result = response;
  }
  const recovery = flags.recover.map((value) => ` --recover ${value}`).join("");
  const command = `npx @pakshi/cli basin ${operation === "plan" ? "apply" : operation} ${target}${recovery} --confirm ${worker}`;
  const details =
    operation === "destroy"
      ? "Disconnect all Runtimes first. Drain the stream and preserve the table before deleting. Deleting a stream discards buffered events. Pakshi keeps the state Worker and its secrets and never empties a bucket."
      : `Only the private Worker accepts visits. Supply PAKSHI_BASIN_SINK_TOKEN for catalog writes and a separate read-only PAKSHI_BASIN_READ_TOKEN for queries. ${kind === "host" ? `Run \`CLOUDFLARE_ACCOUNT_ID=${account} npx @pakshi/cli host --name ${name} --visits-worker ${reports}\` and redeploy the projects.` : `Set visitsWorker to "${reports}" in pakshi.json and deploy the site.`}`;
  const verbs = confirmed
    ? {
        noop: "No change to",
        keep: "Kept",
        create: "Created",
        resume: "Resumed",
        update: "Updated",
        delete: "Deleted",
      }
    : {
        noop: "No change to",
        keep: "Keep",
        create: "Create",
        resume: "Resume",
        update: "Update",
        delete: "Delete",
      };
  return {
    text: [
      `${confirmed ? "Completed for" : "Preview for"} ${kind} ${name} in Cloudflare account ${account}.`,
      `${verbs[state]} state Worker ${worker} with a Durable Object and two named secrets.`,
      `${verbs[result.bucket]} R2 bucket ${bucket}. ${verbs[result.stream]} Basin stream ${stream}.`,
      `${verbs[result.catalog]} Basin Catalog on ${catalog}. ${verbs[result.sink]} sink ${sink} for default.visits.`,
      `${verbs[result.pipeline]} pipeline ${pipeline}. ${verbs[result.reports]} private Worker ${reports}.`,
      ...(result.legacy ? [`${verbs[result.legacy]} earlier stream ${legacy}.`] : []),
      ...(recovery ? [`Recovery uses ${flags.recover.join(", ")}.`] : []),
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
      catalog,
      sink,
      pipeline,
      reports,
      ...(result.legacy && { legacy }),
      ...(recovery && { recover }),
      changes: result,
      details,
      permissions,
      costs,
      ...(!confirmed && { command }),
    },
  } satisfies Answer;
}, Effect.provide(access));
