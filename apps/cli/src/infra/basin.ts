import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { workerCompatibility } from "@repo/definition/hosting";
import { Stack } from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Alchemist from "alchemy/Alchemist";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Mutable } from "effect/Types";

import { checkReporting } from "./basin-access.ts";
import { basinNames, type Basin, type BasinChanges, type Failure } from "./contract.ts";
import { bucketSettings } from "./storage.ts";

export const reporting = Effect.fnUntraced(function* (request: Basin) {
  const { account, kind, name, action, recover = {} } = request;
  if (Object.keys(recover).length && action !== "plan" && action !== "apply")
    return { error: "unsafe" } as const;
  const { worker, bucket, stream, legacy, sink, pipeline, reports } = basinNames(kind, name);
  const destroy = action === "destroy" || action === "preview-destroy";
  const inspect = action === "prune" || destroy;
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

  const read = yield* Config.Redacted("PAKSHI_BASIN_READ_TOKEN").pipe(
    Config.withDefault(Redacted.make("")),
  );
  const write = yield* Config.Redacted("PAKSHI_BASIN_SINK_TOKEN").pipe(
    Config.withDefault(Redacted.make("")),
  );
  const deploy = yield* Config.Redacted("CLOUDFLARE_API_TOKEN");
  const tokens = [read, write, deploy].map((token) => Redacted.value(token).trim());
  if (!inspect && (tokens.includes("") || new Set(tokens).size !== tokens.length))
    return { error: "credentials" } as const;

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
      const events = yield* Cloudflare.Basin.Stream("EventsV2", {
        name: stream,
        schema: { fields: [...schema.fields] },
        http: false,
        workerBinding: { enabled: true },
      }).pipe(adopt(recover.stream !== undefined));
      const catalog = yield* Cloudflare.Basin.Catalog("Catalog", {
        bucket: storage,
        token: write,
        compaction: { state: "enabled" },
        snapshotExpiration: { state: "enabled", maxSnapshotAge: "7d", minSnapshotsToKeep: 1 },
      }).pipe(adopt(recover.catalog !== undefined));
      const destination = yield* Cloudflare.Basin.Sink("Sink", {
        type: "basin_catalog",
        name: sink,
        catalog,
        table: { namespace: "default", name: "visits" },
        token: write,
        format: { type: "parquet", compression: "zstd" },
        rollingPolicy: { intervalSeconds: 60 },
      }).pipe(adopt(recover.sink !== undefined));
      yield* Cloudflare.Basin.Pipeline("Load", {
        name: pipeline,
        sql: Output.interpolate`INSERT INTO ${destination.name} SELECT * FROM ${events.name}`,
      }).pipe(adopt(recover.pipeline !== undefined));
      const service = yield* Cloudflare.Worker("Reports", {
        name: reports,
        main: fileURLToPath(new URL("./visits/visits-worker.js", import.meta.url)),
        bundle: false,
        workersDev: { enabled: false, previewsEnabled: false },
        compatibility: {
          date: workerCompatibility.compatibilityDate,
          flags: workerCompatibility.compatibilityFlags,
        },
        observability: { enabled: false },
        env: {
          VISITS_STREAM: events,
          BASIN_BUCKET: storage.bucketName,
          BASIN_ACCOUNT: account,
          BASIN_READ_TOKEN: read,
        },
      }).pipe(RemovalPolicy.retain());
      return { bucket: storage.bucketName, stream: events.streamId, reports: service.workerName };
    }),
  );

  function changes(plan: Alchemist.StackPlan): typeof BasinChanges.Type | typeof Failure.Type {
    if (plan.actions.length) return { error: "unsafe" };
    const result: Mutable<typeof BasinChanges.Type> = {
      bucket: "noop",
      stream: "noop",
      catalog: "noop",
      sink: "noop",
      pipeline: "noop",
      reports: "noop",
    };
    for (const { fqn, resourceType, action: proposed } of plan.resources) {
      if (proposed === "adopted") return { error: "occupied" };
      const saved = plan.native.deletions[fqn]?.state ?? plan.native.resources[fqn]?.state;
      const action = proposed === "orphaned" && fqn === "Reports" && inspect ? "delete" : proposed;
      if (
        action === "replace" ||
        action === "orphaned" ||
        (action === "delete") !== inspect ||
        saved?.status === "replaced" ||
        saved?.status === "replacing" ||
        saved?.props?.forceDestroy
      )
        return { error: "unsafe" };
      const output = saved?.attr;
      if (output ? output.accountId !== account : inspect) return { error: "unsafe" };
      if (fqn === "Visits" && resourceType === Cloudflare.R2.Bucket.Type) {
        if (output && (output.bucketName !== bucket || output.domains?.length))
          return { error: "unsafe" };
        result.bucket = action;
      } else if (
        (fqn === "EventsV2" || fqn === "Events") &&
        resourceType === Cloudflare.Basin.Stream.Type
      ) {
        const old = fqn === "Events";
        if (output && (output.name !== (old ? legacy : stream) || !output.streamId))
          return { error: "unsafe" };
        result[old ? "legacy" : "stream"] = action;
      } else if (fqn === "Catalog" && resourceType === Cloudflare.Basin.Catalog.Type) {
        if (output && (output.bucketName !== bucket || !output.catalogId))
          return { error: "unsafe" };
        result.catalog = action;
      } else if (fqn === "Sink" && resourceType === Cloudflare.Basin.Sink.Type) {
        if (
          output &&
          (output.name !== sink ||
            !output.sinkId ||
            output.bucket !== bucket ||
            output.tableName !== "visits" ||
            output.namespace !== "default")
        )
          return { error: "unsafe" };
        result.sink = action;
      } else if (fqn === "Load" && resourceType === Cloudflare.Basin.Pipeline.Type) {
        if (output && (output.name !== pipeline || !output.pipelineId)) return { error: "unsafe" };
        result.pipeline = action;
      } else if (fqn === "Reports" && resourceType === Cloudflare.Worker.Type) {
        if (
          output &&
          (output.workerName !== reports ||
            !output.workerId ||
            output.namespace ||
            output.domain ||
            output.routes?.length ||
            output.urls?.length ||
            saved?.removalPolicy !== "retain")
        )
          return { error: "unsafe" };
        result.reports = action;
      } else return { error: "unsafe" };
    }
    // A cold adoption, deferred lookup or completed resource cannot authorize recovery.
    for (const [key, fqn, id] of [
      ["catalog", "Catalog", "catalogId"],
      ["stream", "EventsV2", "streamId"],
      ["sink", "Sink", "sinkId"],
      ["pipeline", "Load", "pipelineId"],
    ] as const) {
      if (!recover[key]) continue;
      const node = plan.native.resources[fqn];
      const state = node?.state;
      if (
        node?.action !== "create" ||
        state?.status !== "creating" ||
        state.propsIncomplete ||
        state.logicalId !== fqn ||
        state.fqn !== fqn ||
        state.resourceType !== node.resource.Type ||
        state.attr?.[id] !== recover[key] ||
        result[key] !== "create"
      )
        return { error: "unsafe" };
      result[key] = "resume";
    }
    return result;
  }

  const plan = yield* Alchemist.plan({
    stack,
    profile: "pakshi",
    stage: "main",
    operation: inspect ? "destroy" : "deploy",
    updateStateStore: action === "install",
    // Only a full teardown may remove the immutable stream from earlier installations.
    ...(!inspect && { exclude: ["Events"] }),
  });
  const result = changes(plan);
  if ("error" in result) return result;

  const checked = yield* checkReporting(request, plan, result, read, write, schema.fields);
  if ("error" in checked) return checked;
  if (
    action !== "plan" &&
    action !== "preview-destroy" &&
    action !== "prune" &&
    Alchemist.hasChanges(plan)
  )
    yield* Alchemist.apply(plan);
  return checked;
});
