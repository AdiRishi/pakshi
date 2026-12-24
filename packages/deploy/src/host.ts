import type * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Alchemy from "alchemy";
import type * as Layer from "effect/Layer";

import type { Query } from "./store.ts";
import type { Target } from "./target.ts";

/** Where a release goes. The release procedure is the same for every host. */
export interface Host {
  readonly site: string;
  readonly staff: string;
  /** Returns undefined if the site has no deployment database and `create` is false. */
  openDatabase(create: boolean): Promise<Query | undefined>;
  /** Reads and writes the site's own data. */
  query(databaseId: string): Query;
  workerExists(worker: string): Promise<boolean>;
  /**
   * Names the build and the deployment that visitors have, as the Site Worker's own settings do.
   * Pages can't tell, because a cache or a slow location can still answer with an older one.
   * Undefined if there is no site yet.
   */
  siteRelease(): Promise<string | undefined>;
  /**
   * Adds a Runtime version to the deployment without any traffic. Requests that ask for it can
   * reach it, while visitors, jobs and staff stay on the live version.
   */
  stageRuntime(version: string): Promise<void>;
  promoteRuntime(version: string): Promise<void>;
  readonly hostnames: { list(): Promise<readonly string[]> };
  readObject(key: string): Promise<Uint8Array>;
  writeObject(key: string, bytes: Uint8Array): Promise<void>;
  readonly providers: Layer.Layer<Cloudflare.Providers, never, Alchemy.StackServices>;
  /** Runs the Workers, database and buckets on this machine. */
  readonly local?: true;
}
export type OpenHost<H extends Host = Host> = (target: Target) => Promise<H>;
