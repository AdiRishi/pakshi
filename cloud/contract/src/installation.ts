import { FileHash, Hostname } from "@repo/deploy/shared";
import * as Schema from "effect/Schema";

/** The engine settings that `pakshi host` writes. */
export const Installation = Schema.Struct({
  /** Full SHA-256 hashes of added-modules.js files reviewed by the operator. */
  approvedRuntimeAdditions: Schema.optionalKey(Schema.Array(FileHash)),
  /** Starts the names of all data of the projects. */
  prefix: Schema.String,
  /** The name of the edge Worker. */
  edge: Schema.String,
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
  /**
   * The ID of the zone that takes the domains of customers. `null` without a zone of its own for
   * `sitesDomain`, because the edge then can't answer for every hostname that leads there.
   */
  domainsZone: Schema.NullOr(Schema.String),
});
export type Installation = typeof Installation.Type;
