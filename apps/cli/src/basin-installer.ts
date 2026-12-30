import { readFile, writeFile } from "node:fs/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { Stack } from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { DestroyError } from "alchemy/Apply";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { basinNames, type Change, Installation, type Outcome } from "./basin.ts";

const { account, kind, name, action } = Schema.decodeSync(Schema.fromJsonString(Installation))(
  process.argv[2] ?? "",
);
const { worker, bucket, stream } = basinNames(kind, name);
const destroy = action === "destroy" || action === "preview-destroy";
const { schema } = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      schema: Schema.Struct({
        fields: Schema.Array(
          Schema.Struct({
            name: Schema.NonEmptyString,
            type: Schema.Literals(["string", "int32", "int64"]),
            required: Schema.Boolean,
          }),
        ),
      }),
    }),
  ),
)(await readFile(new URL("./visits/stream.json", import.meta.url), "utf8"));

const stack = Stack(
  "PakshiBasin",
  {
    state: Cloudflare.state({ accountId: account, workerName: worker }),
    providers: Cloudflare.providers(),
  },
  Effect.gen(function* () {
    const storage = yield* Cloudflare.R2.Bucket("Visits", {
      name: bucket,
      lifecycleRules: [
        {
          id: "Default Multipart Abort Rule",
          enabled: true,
          abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 604800 } },
        },
      ],
    });
    const events = yield* Cloudflare.Basin.Stream("Events", {
      name: stream,
      schema: { fields: [...schema.fields] },
      http: false,
      workerBinding: { enabled: true },
    });
    return { bucket: storage.bucketName, stream: events.streamId };
  }),
);

function changes(plan: Alchemist.StackPlan): Outcome {
  if (plan.actions.length) return { error: "unsafe" };
  let bucketChange: Change = "noop";
  let streamChange: Change = "noop";
  for (const { fqn, resourceType, action } of plan.resources) {
    // R2 considers a matching name sufficient evidence to adopt an existing bucket.
    if (action === "adopted") return { error: "occupied" };
    if (action === "replace" || action === "orphaned" || (action === "delete") !== destroy)
      return { error: "unsafe" };
    const saved = plan.native.deletions[fqn]?.state ?? plan.native.resources[fqn]?.state;
    if (
      saved &&
      (saved.status === "replaced" || saved.status === "replacing" || saved.props?.forceDestroy)
    )
      return { error: "unsafe" };
    const output = saved?.attr;
    if (action === "delete" && !output) return { error: "unsafe" };
    if (fqn === "Visits" && resourceType === Cloudflare.R2.Bucket.Type) {
      if (
        output &&
        (output.accountId !== account || output.bucketName !== bucket || output.domains?.length)
      )
        return { error: "unsafe" };
      bucketChange = action;
    } else if (fqn === "Events" && resourceType === Cloudflare.Basin.Stream.Type) {
      if (output && (output.accountId !== account || output.name !== stream || !output.streamId))
        return { error: "unsafe" };
      streamChange = action;
    } else return { error: "unsafe" };
  }
  return { bucket: bucketChange, stream: streamChange };
}

const run = Effect.gen(function* () {
  const plan = yield* Alchemist.plan({
    stack,
    profile: "pakshi",
    stage: "main",
    operation: destroy ? "destroy" : "deploy",
    updateStateStore: action === "upgrade" || action === "install",
  });
  if (action === "upgrade") return { bucket: "noop", stream: "noop" } as const;
  const result = changes(plan);
  if (
    action !== "plan" &&
    action !== "preview-destroy" &&
    !("error" in result) &&
    Alchemist.hasChanges(plan)
  )
    yield* Alchemist.apply(plan);
  return result;
});

function failure(cause: Cause.Cause<Effect.Error<typeof run>>): Outcome {
  const error = Cause.squash(cause);
  if (Predicate.isTagged(error, "OwnedBySomeoneElse")) return { error: "occupied" };
  if (
    error instanceof DestroyError &&
    error.failures.some((item) => Predicate.isTagged(Cause.squash(item.cause), "BucketNotEmpty"))
  )
    return { error: "notEmpty" };
  return { error: "failed" };
}

const exit = await Effect.runPromiseExit(
  run.pipe(Effect.scoped, Effect.provide(Alchemist.layer())),
);
const outcome = Exit.isSuccess(exit) ? exit.value : failure(exit.cause);
await writeFile("outcome.json", JSON.stringify(outcome));
