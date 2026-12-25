import { createHmac } from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What `cloud/infra` made, and prints at its end. */
export const Installation = Schema.Struct({
  /** Starts the name of each project's database and bucket. */
  prefix: Schema.String,
  /** The name of the edge Worker. */
  edge: Schema.String,
  /** The names of the dispatch namespaces. */
  sites: Schema.String,
  runtimes: Schema.String,
  siteCandidates: Schema.String,
  runtimeCandidates: Schema.String,
  /** The ID of the KV namespace. */
  directory: Schema.String,
  /** The bucket with the builds of all projects. */
  builds: Schema.String,
  sitesDomain: Schema.String,
  studioDomain: Schema.String,
});
export type Installation = typeof Installation.Type;

/** One installation of Pakshi Cloud. */
export class Platform extends Context.Service<
  Platform,
  Installation & {
    /** All secrets of all projects follow from it. Whoever loses it signs everybody out. */
    readonly masterSecret: Redacted.Redacted;
  }
>()("@repo/cloud-projects/Platform") {}

export interface Project {
  /** Never changes, and nobody else ever gets it. The data has this name. */
  readonly id: string;
  /** Checked with `refuseProjectName`. The Workers and the addresses have this name. */
  readonly name: string;
}

/** The project's own secret for one purpose. It is the same each time, so nobody has to store it. */
export const deriveSecret = (purpose: "PAKSHI_SECRET" | "PAKSHI_KEY", { id }: Project) =>
  Effect.map(Platform, ({ masterSecret }) =>
    Redacted.make(
      createHmac("sha256", Redacted.value(masterSecret)).update(`${purpose} ${id}`).digest("hex"),
    ),
  );

/** The name of the project's database, and of its bucket. */
export const dataName = ({ id }: Project) =>
  Effect.map(Platform, ({ prefix }) => `${prefix}-${id}`);

export const siteAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ sitesDomain }) => `https://${name}.${sitesDomain}`);
export const studioAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ studioDomain }) => `https://${name}.${studioDomain}`);
