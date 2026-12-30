import { Account } from "@repo/deploy";
import { findBucket } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { basinNames, BasinChanges, type operations } from "../infra/contract.ts";
import { runStack } from "../infra/run.ts";
import type { Answer } from "../output.ts";
import { access, installation, type TargetFlags } from "./infrastructure.ts";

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

export const basin = Effect.fnUntraced(function* (
  flags: TargetFlags & { readonly operation: (typeof operations)[number] },
) {
  const { operation } = flags;
  const { account, kind, name, worker, confirmed, state, target } = yield* installation(
    flags,
    operation === "plan",
  );
  const { bucket, stream } = basinNames(kind, name);
  if (state === "create") {
    if (operation === "destroy")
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

  let result: typeof BasinChanges.Type;
  if (state === "create" && !confirmed) result = { bucket: "create", stream: "create" };
  else {
    const action =
      operation === "destroy" && !confirmed
        ? "preview-destroy"
        : !confirmed
          ? "plan"
          : state === "create"
            ? "install"
            : operation;
    const response = yield* runStack({ stack: "basin", account, kind, name, action }, BasinChanges);
    if ("error" in response)
      return yield* new BasinError({ message: `${worker}: ${errors[response.error]}` });
    result = response;
  }
  const command = `pakshi basin ${operation === "plan" ? "apply" : operation} ${target} --confirm ${worker}`;
  const details =
    operation === "destroy"
      ? "Deleting a stream discards buffered events. Pakshi keeps the state Worker and its secrets and never empties a bucket."
      : "Only Worker bindings can ingest events. This does not connect sites or enable reporting.";
  const verbs = confirmed
    ? {
        noop: "No change to",
        keep: "Kept",
        create: "Created",
        update: "Updated",
        delete: "Deleted",
      }
    : {
        noop: "No change to",
        keep: "Keep",
        create: "Create",
        update: "Update",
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
