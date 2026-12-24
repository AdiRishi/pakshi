import type * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Alchemy from "alchemy";
import type { StateStoreError } from "alchemy/State/State";
import type { StateEncryption } from "alchemy/State/StateEncryption";
import type * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";

import type { EnvironmentRelease, RuntimeProps, SiteProps } from "./environment.ts";
import type { Send } from "./runtime.ts";
import type { Resources, Stack } from "./session.ts";
import type { OperatorSettings } from "./settings.ts";
import type { Query } from "./store.ts";
import type { Target } from "./target.ts";

/** Which uploaded Runtime must answer. A Worker on this machine has no ID. */
export type RuntimeId = string | undefined;

export interface RuntimeWorker {
  /** Known once the Runtime is uploaded and the host can save a build. */
  readonly id: Alchemy.Input<RuntimeId>;
  /** Adds the Site Worker, which calls this Runtime. Its ID changes with each upload. */
  readonly site: (
    props: SiteProps,
  ) => Resources<{ readonly id: Alchemy.Input<string | undefined> }>;
}

/** Where a site keeps its data. */
export interface Storage {
  readonly databaseId: string;
  readonly filesBucketName: string;
}

/** What visitors get from one deployment. */
export interface Uploaded {
  readonly buildId: string;
  readonly deployment: number;
  readonly site: string | undefined;
  readonly runtime: RuntimeId;
}

/**
 * Where a release goes. The release procedure is the same for every host. A host adds its two
 * Workers, and says how to reach a new Runtime, how it takes over and what switches visitors.
 */
export interface Host {
  /** The address that a new site starts with. */
  readonly site: string;
  /** Where staff reach the Runtime. */
  readonly staff: string;
  /** Where other services reach the modules' webhooks, ending in a slash. */
  readonly publicUrl: string;
  /** The ID that the site's data, jobs and workflow runs are saved under. */
  readonly environment: string;
  readonly providers: Layer.Layer<Cloudflare.Providers, never, Alchemy.StackServices>;
  /** Seals the deployment record, which holds every secret of the site. */
  readonly encryption?: Layer.Layer<StateEncryption, StateStoreError>;
  /** The Runtime's operator token, if the host already has one. */
  readonly staffToken?: Redacted.Redacted<string>;
  /** Returns undefined if the site has no deployment database and `create` is false. */
  openDatabase(create: boolean): Promise<Query | undefined>;
  /** Deletes the deployment database. */
  deleteDatabase(): Promise<void>;
  /** Finds the site's data without its deployment record, if there is any. */
  findStorage(): Promise<Storage | undefined>;
  /** Tells whoever deploys the site how a deleted database comes back. */
  undelete(databaseId: string): string;
  /** Reads and writes the site's own data. */
  query(databaseId: string): Query;
  readObject(key: string): Promise<Uint8Array>;
  writeObject(key: string, bytes: Uint8Array): Promise<void>;
  readonly hostnames: { list(): Promise<readonly string[]> };
  /**
   * Names the build and the deployment that visitors have, from what the host itself has saved.
   * Pages can't tell, because a cache or a slow location can still answer with an older one.
   * Undefined if there is no site yet.
   */
  siteRelease(): Promise<string | undefined>;
  /** Makes sure that the release may use its names, before the first Worker goes up. */
  claim?(stack: Stack, environment: Resources<unknown>, first: boolean): ReturnType<Stack["apply"]>;
  runtimeWorker(release: EnvironmentRelease, props: RuntimeProps): Resources<RuntimeWorker>;
  /**
   * Settings that only the Runtime has. A host never writes them to the deployment record in
   * readable form. `runtimeWorker` binds the names in `EnvironmentRelease.runtimeOnly`.
   */
  readonly runtimeOnly: {
    /** Names the ones that the live Runtime has. */
    list(): Promise<readonly string[]>;
    /**
     * Has the next Runtime that is uploaded get these: `given` by the operator now, and `kept`
     * from the live Runtime. A given one only stays if that Runtime goes live.
     */
    stage(given: OperatorSettings, kept: readonly string[]): Promise<void>;
  };
  /** Reaches a Runtime that may have no traffic yet. */
  connect(runtime: RuntimeId): Promise<Send>;
  /** Gives the new Runtime the traffic of the live site, if that happens before the switch. */
  takeOver?(runtime: string, live: boolean): Promise<void>;
  /**
   * Gives visitors the uploaded site, unless the upload has already done that. `hold` fails once
   * another deployment has taken over, so a host calls it again before each attempt.
   */
  switchTo?(next: Uploaded, hold: () => Promise<void>): Promise<void>;
  /** Runs the Workers, database and buckets on this machine. */
  readonly local?: true;
}
export type OpenHost<H extends Host = Host> = (target: Target) => Promise<H>;
