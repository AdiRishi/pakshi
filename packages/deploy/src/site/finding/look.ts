import * as Effect from "effect/Effect";

import { findQueues, type Queue } from "../../cloudflare/queues.ts";
import { findBucket, findDatabase } from "../../cloudflare/storage.ts";
import {
  findWorker,
  listLiveVersions,
  readVersion,
  type Version,
  type Worker,
} from "../../cloudflare/workers.ts";
import { findWorkflow } from "../../cloudflare/workflows.ts";
import { NameTaken, NotDeployed } from "../errors.ts";
import { readLabel, type Label } from "../versions/label.ts";
import { namesOf, type Names } from "./names.ts";

export interface FoundWorker {
  readonly name: string;
  readonly url: string;
  /** Has Pakshi's tag. */
  readonly ours: boolean;
  /** What visitors get. A Worker that was only just created has none. */
  readonly live: Version | null;
  readonly label: Label | null;
  /** The queues that it works through. */
  readonly consumes: readonly string[];
}

/** What a site has in the account now. */
export interface FoundSite {
  readonly names: Names;
  readonly site: FoundWorker | null;
  readonly runtime: FoundWorker | null;
  readonly database: string | null;
  readonly bucket: string | null;
  /** The passages and words that a search looks through. It is made before the search indexes. */
  readonly searchDatabase: string | null;
  readonly jobs: Queue | null;
  readonly deadJobs: Queue | null;
  /** Only a site that has workflows gets it. */
  readonly workflows: boolean;
}

export const foundWorker = (
  { name, tags, subdomain, references }: Worker,
  live: Version | null,
  mark: string,
): FoundWorker => ({
  name,
  url: subdomain.url ?? "",
  ours: tags.includes(mark),
  live,
  label: live && readLabel(live),
  consumes: references.queues.map(({ queue_name }) => queue_name),
});

const lookAtWorker = Effect.fnUntraced(function* (name: string, mark: string) {
  const worker = yield* findWorker(name);
  if (!worker) return null;
  const [live] = yield* listLiveVersions(name);
  return foundWorker(worker, live === undefined ? null : yield* readVersion(name, live), mark);
});

/** Looks at everything of a site, and changes nothing. */
export const lookAtSite = Effect.fn("lookAtSite")(function* (name: string) {
  const names = namesOf(name);
  const { queues, ...found } = yield* Effect.all(
    {
      site: lookAtWorker(names.site, names.mark),
      runtime: lookAtWorker(names.runtime, names.mark),
      database: findDatabase(names.database),
      bucket: findBucket(names.bucket),
      searchDatabase: findDatabase(names.searchDatabase),
      queues: findQueues([names.jobs, names.deadJobs]),
      workflows: findWorkflow(names.workflows),
    },
    { concurrency: "unbounded" },
  );
  const state: FoundSite = {
    names,
    ...found,
    jobs: queues.get(names.jobs) ?? null,
    deadJobs: queues.get(names.deadJobs) ?? null,
  };
  return state;
});

/**
 * Refuses names that belong to somebody else. A database, a bucket and a queue have no tags, so they
 * count as Pakshi's if one of the two Workers is. The site's Worker is made first and deleted last.
 */
export const checkOwner = Effect.fnUntraced(function* (state: FoundSite) {
  const { names, site, runtime, database, searchDatabase, bucket, jobs, deadJobs, workflows } =
    state;
  const workers = [site, runtime].flatMap((worker) => worker ?? []);
  const taken = workers.flatMap(({ ours, name }) => (ours ? [] : [`a Worker called ${name}`]));
  if (!workers.some(({ ours }) => ours)) {
    if (database !== null) taken.push(`a database called ${names.database}`);
    if (searchDatabase !== null) taken.push(`a database called ${names.searchDatabase}`);
    if (bucket !== null) taken.push(`a bucket called ${names.bucket}`);
    for (const queue of [jobs, deadJobs])
      if (queue) taken.push(`a queue called ${queue.queue_name}`);
    if (workflows) taken.push(`a workflow called ${names.workflows}`);
  }
  if (taken.length) return yield* new NameTaken({ site: names.site, taken });
});

export interface LiveWorker extends FoundWorker {
  readonly live: Version;
  readonly label: Label;
}

const isLive = (worker: FoundWorker | null): worker is LiveWorker =>
  !!worker?.ours && worker.live !== null && worker.label !== null;

/** A site that visitors can see. */
export const lookAtLiveSite = Effect.fn("lookAtLiveSite")(function* (name: string) {
  const state = yield* lookAtSite(name);
  const { site, runtime, database } = state;
  const release = isLive(site) ? site.label.release : undefined;
  if (!isLive(site) || !isLive(runtime) || release === undefined || database === null)
    return yield* new NotDeployed({ site: name });
  return { ...state, site, runtime, database, release };
});
export type LiveSite = Effect.Success<ReturnType<typeof lookAtLiveSite>>;
