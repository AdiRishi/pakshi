import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CloudflareError } from "./cloudflare/errors.ts";
import { deleteSearchInstance, findSearchInstances } from "./cloudflare/search.ts";
import { deleteBucket } from "./cloudflare/storage.ts";
import { retireWidget, savedWidgetKeys } from "./cloudflare/turnstile.ts";
import { deleteWorker } from "./cloudflare/workers.ts";
import { deleteWorkflow } from "./cloudflare/workflows.ts";
import { report } from "./progress.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { type FoundSite, lookAtSite, refuseOwnTool } from "./site/finding/look.ts";
import { backupWorkflow, siteWorkflow } from "./site/finding/names.ts";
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
  yield* refuseOwnTool(state);
  const ours = (worker: FoundSite["site"]) => (worker?.ours ? worker : null);
  const site = ours(state.site);
  const runtime = ours(state.runtime);
  if (!site && !runtime) return yield* new NothingToDestroy({ site: name });
  const { names, bucket, workflows } = state;
  const widget = runtime?.live && readText(runtime.live, "PAKSHI_WIDGET");
  const widgets = new Set(bucket ? yield* savedWidgetKeys(bucket) : []);
  if (widget) widgets.add(widget);
  const hasSearch = runtime?.live?.bindings?.some(({ name }) => name === "AI_SEARCH") ?? false;
  const searchIndexes = hasSearch || !runtime?.label ? yield* findSearchInstances(names.mark) : [];
  return {
    ...state,
    searchIndexes,
    widgets,
    site,
    runtime,
    words: [
      ...[...widgets].map((key) => "the Turnstile widget " + key),
      ...searchIndexes.map((index) => `the search index ${index}`),
      ...(bucket === null ? [] : [`the bucket ${names.bucket} with its files`]),
      ...(state.backups ? [`the workflow ${names.backups} with its runs`] : []),
      ...(workflows ? [`the workflow ${names.workflows} with its runs`] : []),
      ...(runtime ? [`the Worker ${runtime.name} with the site's database`] : []),
      ...(site ? [`the Worker ${site.name}`] : []),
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
  yield* report("Looking for webhooks at payment providers");
  return yield* openRuntime(runtime, bucket).pipe(
    Effect.flatMap((client) => client.disconnect),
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
  widgets,
  bucket,
  workflows,
  backups,
}: Effect.Success<ReturnType<typeof findOwned>>) {
  const webhooks = yield* disconnect({ runtime, bucket });
  yield* Effect.forEach(searchIndexes, (name) => deleteSearchInstance(name, names.mark), {
    discard: true,
  });
  if (backups) yield* deleteWorkflow(backupWorkflow(names));
  for (const key of widgets) yield* retireWidget(names.mark, key);
  if (bucket !== null && !(yield* deleteBucket(names.bucket, "10 minutes")))
    return yield* new CloudflareError({
      doing: `delete the bucket ${names.bucket}`,
      status: 503,
      codes: [],
      detail: "It is still deleting the files.",
    });
  if (workflows) yield* deleteWorkflow(siteWorkflow(names));
  if (runtime) yield* deleteWorker(runtime.name, names.mark);
  if (site) yield* deleteWorker(site.name, names.mark);
  return {
    /** The webhooks that somebody has to delete by hand. `null` if the Runtime didn't answer. */
    webhooks,
    address: (runtime?.live && readText(runtime.live, addressBinding)) ?? site?.url ?? names.site,
  };
});
