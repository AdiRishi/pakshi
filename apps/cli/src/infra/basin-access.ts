import { fromEnv, Retry, type CloudflareOpContext } from "@distilled.cloud/cloudflare";
import {
  getPipeline,
  getStream,
  getSink,
  updateSink,
  updatePipelineTables,
  type SourceField,
} from "@distilled.cloud/cloudflare/pipelines";
import { listObjects } from "@distilled.cloud/cloudflare/r2";
import { getR2DataCatalog } from "@distilled.cloud/cloudflare/r2-data-catalog";
import {
  deleteWorker,
  getWorker,
  getLegacyScriptSubdomain,
} from "@distilled.cloud/cloudflare/workers";
import type * as Alchemist from "alchemy/Alchemist";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { basinNames, type Basin, type BasinChanges, type Failure } from "./contract.ts";

const unsafe = { error: "unsafe" } as const;

export const checkReporting = Effect.fnUntraced(
  function* (
    { kind, name, action, account }: Basin,
    plan: Alchemist.StackPlan,
    result: typeof BasinChanges.Type,
    read: Redacted.Redacted<string>,
    write: Redacted.Redacted<string>,
    fields: readonly SourceField[],
  ): Effect.fn.Return<typeof BasinChanges.Type | typeof Failure.Type, Error, CloudflareOpContext> {
    const { bucket, sink, stream, legacy, reports, pipeline } = basinNames(kind, name);
    const destroy = action === "destroy" || action === "preview-destroy";
    const inspect = action === "prune" || destroy;
    const saved = (key: string) =>
      plan.native.deletions[key]?.state ?? plan.native.resources[key]?.state;
    const catalog = saved("Catalog");
    const destination = saved("Sink");
    const service = saved("Reports");
    const previous = catalog?.props?.token;
    const rotate =
      !inspect &&
      destination?.attr &&
      (result.sink === "resume" ||
        (Redacted.isRedacted(previous) && Redacted.value(previous) !== Redacted.value(write)));
    if (
      !inspect &&
      Redacted.isRedacted(previous) &&
      Redacted.value(previous) === Redacted.value(read)
    )
      return { error: "credentials" } as const;

    if (action === "prune" && (!catalog?.attr || !destination?.attr || !saved("Visits")?.attr))
      return unsafe;
    if (
      result.catalog === "resume" &&
      (!saved("Visits")?.attr ||
        catalog?.props?.bucket?.bucketName !== bucket ||
        catalog.props.bucket.accountId !== account ||
        !Redacted.isRedacted(previous))
    )
      return unsafe;
    if (catalog?.attr) {
      const found = yield* getR2DataCatalog({ accountId: account, bucketName: bucket }).pipe(
        Effect.catchTag(["NoSuchBucket", "WarehouseNotFound"], () => Effect.succeed(null)),
      );
      if (
        found
          ? found.bucket !== bucket ||
            found.id !== catalog.attr.catalogId ||
            (!destroy && found.status !== "active")
          : !destroy
      )
        return unsafe;
    }
    if (
      result.sink === "resume" &&
      (!catalog?.attr ||
        destination?.props?.name !== sink ||
        destination.props.catalog?.catalogId !== catalog.attr.catalogId ||
        destination.props.catalog?.accountId !== account ||
        destination.props.catalog?.bucketName !== bucket ||
        destination.props.type !== "basin_catalog" ||
        destination.props.table?.name !== "visits" ||
        destination.props.table?.namespace !== "default")
    )
      return unsafe;
    if (destination?.attr) {
      const found = yield* getSink({ accountId: account, sinkId: destination.attr.sinkId }).pipe(
        Effect.catchTag("SinkNotFound", () => Effect.succeed(null)),
      );
      if (
        found
          ? found.name !== sink ||
            found.id !== destination.attr.sinkId ||
            found.config?.bucket !== bucket ||
            !("tableName" in found.config) ||
            found.config.tableName !== "visits" ||
            found.config.namespace !== "default" ||
            (result.sink === "resume" &&
              (found.type === "r2" ||
                found.config.accountId !== account ||
                found.config.rollingPolicy?.intervalSeconds !== 60 ||
                found.format?.type !== "parquet" ||
                found.format.compression !== "zstd" ||
                found.usedBy?.length))
          : !destroy
      )
        return unsafe;
    }
    if (action === "prune") return result;
    for (const [key, expected] of [
      ["EventsV2", stream],
      ["Events", legacy],
    ] as const) {
      const events = saved(key)?.attr;
      if (!events) continue;
      const found = yield* getStream({ accountId: account, streamId: events.streamId }).pipe(
        Effect.catchTag("StreamNotFound", () => Effect.succeed(null)),
      );
      if (
        found
          ? found.id !== events.streamId ||
            found.name !== expected ||
            (!destroy && (found.http?.enabled !== false || !found.workerBinding?.enabled))
          : !destroy
      )
        return unsafe;
      if (key === "EventsV2" && result.stream === "resume") {
        const props = saved(key)?.props;
        const observed = found?.schema?.fields;
        if (
          props?.name !== stream ||
          props.http !== false ||
          !props.workerBinding?.enabled ||
          (found?.format && (found.format.type !== "json" || found.format.unstructured)) ||
          observed?.length !== fields.length ||
          props.schema?.fields?.length !== fields.length ||
          fields.some(({ name, type, required }, index) =>
            [observed[index], props.schema.fields[index]].some(
              (field) =>
                field?.name !== name ||
                field.type !== type ||
                (field.required ?? false) !== required,
            ),
          )
        )
          return unsafe;
      }
    }
    const loader = saved("Load");
    const load = loader?.attr;
    if (load) {
      const found = yield* getPipeline({ accountId: account, pipelineId: load.pipelineId }).pipe(
        Effect.catchTag("PipelineNotExists", () => Effect.succeed(null)),
      );
      if (found ? found.name !== pipeline || found.id !== load.pipelineId : !destroy) return unsafe;
      if (
        result.pipeline === "resume" &&
        (loader?.props?.name !== pipeline ||
          loader?.props?.sql !== `INSERT INTO ${sink} SELECT * FROM ${stream}` ||
          found?.sql !== loader?.props?.sql ||
          found?.tables?.length !== 2 ||
          found.outdated ||
          !destination?.attr ||
          !saved("EventsV2")?.attr)
      )
        return unsafe;
      if (
        found &&
        !destroy &&
        (!found.tables?.some(
          (row) => row.type === "stream" && row.id === saved("EventsV2")?.attr?.streamId,
        ) ||
          !found.tables.some((row) => row.type === "sink" && row.id === destination?.attr?.sinkId))
      )
        return unsafe;
    }
    if (destroy && saved("Visits")?.attr) {
      const files = yield* listObjects({ accountId: account, bucketName: bucket, perPage: 1 }).pipe(
        Effect.catchTag("NoSuchBucket", () => Effect.succeed(null)),
      );
      if (files && !Array.isArray(files.result)) return unsafe;
      if (files && files.result.length) return { error: "notEmpty" };
    }
    if (service?.attr) {
      const current = yield* getWorker({ accountId: account, workerId: reports }).pipe(
        Effect.catchTag("WorkerNotFound", () => Effect.succeed(null)),
      );
      if (!current) return destroy ? result : unsafe;
      if (current.id !== service.attr.workerId || current.name !== reports) return unsafe;
      const access = yield* getLegacyScriptSubdomain({ accountId: account, scriptName: reports });
      if (access.enabled !== false || access.previewsEnabled !== false) return unsafe;
      // Alchemy force-deletes referenced Workers. Remove by immutable ID first, with references protected.
      if (action === "destroy")
        yield* deleteWorker({ accountId: account, workerId: current.id, force: false });
    }
    // The pinned provider ignores sink credential changes. Rotate before committing the catalog credential.
    if (rotate && destination?.attr && action !== "plan") {
      yield* updateSink({
        accountId: account,
        sinkId: destination.attr.sinkId,
        config: { token: write },
      });
      // Pipelines keep their previous sink version until explicitly updated.
      if (load) yield* updatePipelineTables({ accountId: account, pipelineId: load.pipelineId });
    }

    return rotate
      ? {
          ...result,
          sink: result.sink === "resume" ? "resume" : "update",
          ...(load && result.pipeline !== "resume" && { pipeline: "update" as const }),
        }
      : result;
  },
  Retry.none,
  Effect.provide(Layer.merge(fromEnv(), FetchHttpClient.layer)),
);
