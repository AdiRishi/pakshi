import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CloudflareError } from "./cloudflare/errors.ts";
import { deleteQueue, releaseQueue } from "./cloudflare/queues.ts";
import { deleteBucket } from "./cloudflare/storage.ts";
import { deleteVectors, findVectors } from "./cloudflare/vectors.ts";
import { deleteWorker } from "./cloudflare/workers.ts";
import { deleteWorkflow } from "./cloudflare/workflows.ts";
import { Progress } from "./progress.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { type FoundSite, lookAtSite } from "./site/finding/look.ts";
import { addressBinding } from "./site/versions/bindings.ts";
import { readText } from "./site/versions/runtime-version.ts";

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
  const { names, bucket, jobs, deadJobs, workflows } = state;
  const hasSearch = runtime?.live?.bindings?.some(({ name }) => name === "VECTORS") ?? false;
  const searchIndexes = hasSearch ? yield* findVectors(names.mark) : [];
  return {
    ...state,
    searchIndexes,
    site,
    runtime,
    words: [
      ...searchIndexes.map((index) => `the search index ${index}`),
      ...(bucket === null ? [] : [`the bucket ${names.bucket} with its files`]),
      ...(workflows ? [`the workflow ${names.workflows} with its runs`] : []),
      ...(runtime ? [`the Worker ${runtime.name} with the site's database`] : []),
      ...(site ? [`the Worker ${site.name}`] : []),
      ...[jobs, deadJobs].flatMap((queue) => (queue ? [`the queue ${queue.queue_name}`] : [])),
    ],
  };
});

/** Lets the Runtime delete its webhooks. `null` if it can't say whether there are any. */
const disconnect = Effect.fnUntraced(function* ({
  runtime,
  bucket,
}: Pick<FoundSite, "runtime" | "bucket">) {
  // Without a label there is only a placeholder. The key for the Runtime needs the bucket.
  if (!runtime?.label || bucket === null) return [];
  yield* (yield* Progress)("Looking for webhooks at payment providers");
  return yield* openRuntime(runtime, bucket).pipe(
    Effect.flatMap((open) => open().disconnect),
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
  searchIndexes,
  bucket,
  jobs,
  deadJobs,
  workflows,
}: Effect.Success<ReturnType<typeof findOwned>>) {
  const webhooks = yield* disconnect({ runtime, bucket });
  yield* Effect.forEach(searchIndexes, deleteVectors, { discard: true });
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
    address: (runtime?.live && readText(runtime.live, addressBinding)) ?? site?.url ?? names.site,
  };
});
