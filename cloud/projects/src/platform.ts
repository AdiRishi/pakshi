import { createHmac } from "node:crypto";

import { embedding } from "@repo/definition/hosting";
import { listDatabases } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What `cloud/infra` made, and prints at its end. */
export const Installation = Schema.Struct({
  /** Starts the names of all data of the projects. */
  prefix: Schema.String,
  /** The name of the edge Worker. */
  edge: Schema.String,
  /** The names of the dispatch namespaces. */
  sites: Schema.String,
  runtimes: Schema.String,
  siteCandidates: Schema.String,
  runtimeCandidates: Schema.String,
  previews: Schema.String,
  /** The ID of the KV namespace. */
  directory: Schema.String,
  /** The bucket with the builds of all projects. */
  builds: Schema.String,
  sitesDomain: Schema.String,
  studioDomain: Schema.String,
  /**
   * The ID of the zone that takes the domains of customers. `null` without a zone of its own for
   * `sitesDomain`, because the edge then can't answer for every hostname that leads there.
   */
  domainsZone: Schema.NullOr(Schema.String),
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
  /**
   * Never changes, and nobody else ever gets it. The data has this name. It must be random, such as
   * from `crypto.randomUUID()`: a counter would repeat itself after the Cloud site was restored from
   * a backup, and a new project would then find the data of an earlier one.
   */
  readonly id: string;
  /** Checked with `refuseProjectName`. The Workers and the addresses have this name. */
  readonly name: string;
}

/** The project's own secret for one purpose. It is the same each time, so nobody has to store it. */
export const deriveSecret = (
  purpose: "PAKSHI_SECRET" | "PAKSHI_KEY" | `DOMAIN ${string}`,
  { id }: Project,
) =>
  Effect.map(Platform, ({ masterSecret }) =>
    Redacted.make(
      createHmac("sha256", Redacted.value(masterSecret)).update(`${purpose} ${id}`).digest("hex"),
    ),
  );

export const searchEnding = "-search";
const markStart = "pakshi:";

/** The names of the project's data. */
export const namesOf = ({ id }: Project) =>
  Effect.map(Platform, ({ prefix }) => {
    const data = `${prefix}-${id}`;
    return {
      database: data,
      bucket: data,
      /** Only a project that has had a search has these two. */
      searchDatabase: data + searchEnding,
      searchIndex: `${data}-${embedding.index}`,
      /** The description of its search indexes, also of those for models that were used before. */
      mark: markStart + data,
    };
  });
/** The IDs of the project's databases. One request finds both, because their names start alike. */
export const findDatabases = Effect.fn("findDatabases")(function* (project: Project) {
  const names = yield* namesOf(project);
  const found = yield* listDatabases(names.database);
  const idOf = (name: string) => found.find((database) => database.name === name)?.uuid ?? null;
  return { database: idOf(names.database), searchDatabase: idOf(names.searchDatabase) };
});

/** The databases of projects that were found before, by the ID of the project. */
export class DatabaseIds extends Context.Service<DatabaseIds, Map<string, string>>()(
  "@repo/cloud-projects/DatabaseIds",
) {}

/** The start of `database` and `bucket` in a mark. */
export const nameInMark = (mark: string) =>
  mark.startsWith(markStart) ? mark.slice(markStart.length) : null;

/** Where the edge always finds the site, also if it has a domain of its own. */
export const siteAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ sitesDomain }) => `https://${name}.${sitesDomain}`);
export const studioAddress = ({ name }: Project) =>
  Effect.map(Platform, ({ studioDomain }) => `https://${name}.${studioDomain}`);
