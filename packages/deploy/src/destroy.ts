import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CloudflareError } from "./cloudflare/errors.ts";
import { deleteQueue, releaseQueue } from "./cloudflare/queues.ts";
import { deleteBucket, deleteDatabase } from "./cloudflare/storage.ts";
import { deleteVectors, findVectors } from "./cloudflare/vectors.ts";
import { deleteWorker } from "./cloudflare/workers.ts";
import { deleteWorkflow } from "./cloudflare/workflows.ts";
import { Progress } from "./progress.ts";
import { addressBinding } from "./site/bindings.ts";
import { type FoundSite, lookAtSite } from "./site/look.ts";
import { openRuntime } from "./site/runtime-client.ts";
import { readText } from "./site/runtime-version.ts";

export class NothingToDestroy extends Schema.TaggedError<
  NothingToDestroy,
  { readonly brand: unique symbol }
>("@repo/deploy/NothingToDestroy")("NothingToDestroy", { site: Schema.String }) {
  override get message() {
    return `This account has no Pakshi site called "${this.site}". Nothing was deleted. Check the name and the account in pakshi.json.`;
  }
}

/** What `destroySite` would delete, in words. Without a Worker that has Pakshi's tag, nothing is. */
export const findOwned = Effect.fn("findOwned")(function* (name: string) {
  const state = yield* lookAtSite(name);
  const ours = (worker: FoundSite["site"]) => (worker?.ours ? worker : null);
  const site = ours(state.site);
  const runtime = ours(state.runtime);
  if (!site && !runtime) return yield* new NothingToDestroy({ site: name });
  const { names, database, searchDatabase, bucket, jobs, deadJobs, workflows } = state;
  const searchIndexes = searchDatabase === null ? [] : yield* findVectors(names.mark);
  return {
    ...state,
    searchIndexes,
    site,
    runtime,
    words: [
      ...(database === null ? [] : [`the database ${names.database}`]),
      ...(searchDatabase === null ? [] : [`the database ${names.searchDatabase}`]),
      ...searchIndexes.map((index) => `the search index ${index}`),
      ...(bucket === null ? [] : [`the bucket ${names.bucket} with its files`]),
      ...(workflows ? [`the workflow ${names.workflows} with its runs`] : []),
      ...[runtime, site].flatMap((worker) => (worker ? [`the Worker ${worker.name}`] : [])),
      ...[jobs, deadJobs].flatMap((queue) => (queue ? [`the queue ${queue.queue_name}`] : [])),
    ],
  };
});

/** Longer than one try with a provider that never answers. A broken site has to go all the same. */
const patience = "40 seconds";

/**
 * Lets the Runtime delete its webhooks at the payment providers, because only the Runtime has the
 * keys. `null` if it can't say whether there are any.
 */
const disconnect = Effect.fnUntraced(function* ({
  runtime,
  database,
}: Pick<FoundSite, "runtime" | "database">) {
  // Without a label there is only a placeholder. Without a database, this has been done.
  if (!runtime?.live || !runtime.label || database === null) return [];
  const { live } = runtime;
  yield* (yield* Progress)("Looking for webhooks at payment providers");
  return yield* openRuntime(runtime, database).pipe(
    Effect.flatMap((open) => open(live).disconnect),
    Effect.timeout(patience),
    Effect.orElseSucceed(() => null),
  );
});

/**
 * Deletes a site with its data. Repeating an interrupted one finishes it, because the site's Worker
 * goes last, and its tag says that the rest is Pakshi's.
 */
export const destroySite = Effect.fn("destroySite")(function* ({
  names,
  site,
  runtime,
  database,
  searchDatabase,
  searchIndexes,
  bucket,
  jobs,
  deadJobs,
  workflows,
}: Effect.Success<ReturnType<typeof findOwned>>) {
  const webhooks = yield* disconnect({ runtime, database });
  if (database !== null) yield* deleteDatabase(names.database, database);
  // Its database goes last, because it says that there can be indexes.
  yield* Effect.forEach(searchIndexes, deleteVectors, { discard: true });
  if (searchDatabase !== null) yield* deleteDatabase(names.searchDatabase, searchDatabase);
  if (bucket !== null && !(yield* deleteBucket(names.bucket, "10 minutes")))
    return yield* new CloudflareError({
      doing: `delete the bucket ${names.bucket}`,
      status: 503,
      codes: [],
      detail: "It is still deleting the files.",
    });
  if (workflows) yield* deleteWorkflow(names.workflows);
  const queues = [jobs, deadJobs].flatMap((queue) => queue ?? []);
  // A Worker that reads a queue can't be deleted, and neither can a queue that a Worker writes to.
  yield* Effect.forEach(queues, releaseQueue, { discard: true });
  if (runtime) yield* deleteWorker(runtime.name);
  yield* Effect.forEach(queues, deleteQueue, { discard: true });
  if (site) yield* deleteWorker(site.name);
  return {
    /** The webhooks that somebody has to delete by hand. `null` if the Runtime didn't answer. */
    webhooks,
    address: (runtime?.live && readText(runtime.live, addressBinding)) ?? site?.url ?? null,
  };
});
