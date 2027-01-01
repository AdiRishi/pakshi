import { FileHash, Hostname, WorkerName } from "@repo/deploy/shared";
import * as Schema from "effect/Schema";

import { trafficProfiles } from "./traffic.ts";

/** The engine settings that `pakshi host` writes. */
export const Installation = Schema.Struct({
  traffic: Schema.optionalKey(Schema.Literals(trafficProfiles)),
  /** Full SHA-256 hashes of added-modules.js files reviewed by the operator. */
  approvedRuntimeAdditions: Schema.optionalKey(Schema.Array(FileHash)),
  /** Starts the names of all data of the projects. */
  prefix: Schema.String,
  /** The name of the edge Worker. */
  edge: Schema.String,
  /** Optional private Worker for production analytics. */
  visitsWorker: Schema.optionalKey(Schema.NullOr(WorkerName)),
  /** The names of the dispatch namespaces. */
  sites: Schema.String,
  runtimes: Schema.String,
  siteCandidates: Schema.String,
  previews: Schema.String,
  /** The ID of the KV namespace. */
  directory: Schema.String,
  /** The bucket with the builds of all projects. */
  builds: Schema.String,
  sitesDomain: Hostname,
  /** The zone ID for customer domains, or `null` when the installation only serves project addresses. */
  domainsZone: Schema.NullOr(Schema.String),
});
export type Installation = typeof Installation.Type;

export const TrafficBinding = Schema.Struct({
  name: Schema.String,
  type: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  namespaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  simple: Schema.optionalKey(Schema.Struct({ limit: Schema.Int, period: Schema.Int })),
});
