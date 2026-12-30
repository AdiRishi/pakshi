import { readFile } from "node:fs/promises";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { Stack } from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  basinNames,
  type Basin,
  type Change,
  type BasinChanges,
  type Failure,
} from "./contract.ts";
import { bucketSettings } from "./storage.ts";

export const reporting = Effect.fnUntraced(function* ({ account, kind, name, action }: Basin) {
  const { worker, bucket, stream } = basinNames(kind, name);
  const destroy = action === "destroy" || action === "preview-destroy";
  const { schema } = yield* Schema.decodeEffect(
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
  )(
    yield* Effect.promise(() => readFile(new URL("./visits/stream.json", import.meta.url), "utf8")),
  );

  const stack = Stack(
    "PakshiBasin",
    {
      state: Cloudflare.state({ accountId: account, workerName: worker }),
      providers: Cloudflare.providers(),
    },
    Effect.gen(function* () {
      const storage = yield* Cloudflare.R2.Bucket("Visits", {
        name: bucket,
        ...bucketSettings,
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

  function changes(plan: Alchemist.StackPlan): typeof BasinChanges.Type | typeof Failure.Type {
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

  const plan = yield* Alchemist.plan({
    stack,
    profile: "pakshi",
    stage: "main",
    operation: destroy ? "destroy" : "deploy",
    updateStateStore: action === "install",
  });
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
