import * as Effect from "effect/Effect";

import { findBucket } from "../../cloudflare/storage.ts";
import {
  findWorker,
  listLiveVersions,
  readVersion,
  type Version,
  type Worker,
} from "../../cloudflare/workers.ts";
import { findWorkflow } from "../../cloudflare/workflows.ts";
import { NameTaken, NotDeployed, OwnTool } from "../errors.ts";
import { studioAddressBinding } from "../versions/bindings.ts";
import { readLabel, type Label } from "../versions/label.ts";
import { readText } from "../versions/runtime-version.ts";
import { backupWorkflow, namesOf, type Names, siteWorkflow } from "./names.ts";

export interface FoundWorker {
  readonly name: string;
  readonly url: string;
  /** Has Pakshi's tag. */
  readonly ours: boolean;
  /** What visitors get. A Worker that was only just created has none. */
  readonly live: Version | null;
  readonly label: Label | null;
}

/** What a site has in the account now. */
export interface FoundSite {
  readonly names: Names;
  readonly site: FoundWorker | null;
  readonly runtime: FoundWorker | null;
  readonly bucket: string | null;
  /** Only a site that has workflows gets it. */
  readonly workflows: boolean;
  readonly backups: boolean;
}

export const foundWorker = (
  { name, tags, subdomain }: Worker,
  live: Version | null,
  mark: string,
): FoundWorker => ({
  name,
  url: subdomain.url ?? "",
  ours: tags.includes(mark),
  live,
  label: live && readLabel(live),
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
  const found = yield* Effect.all(
    {
      site: lookAtWorker(names.site, names.mark),
      runtime: lookAtWorker(names.runtime, names.mark),
      bucket: findBucket(names.bucket),
      workflows: findWorkflow(siteWorkflow(names)),
      backups: findWorkflow(backupWorkflow(names)),
    },
    { concurrency: "unbounded" },
  );
  return { names, ...found } satisfies FoundSite;
});

/**
 * Refuses names that belong to somebody else. A bucket has no tags, so it counts as
 * Pakshi's if one of the two Workers is. The site's Worker is made first and deleted last.
 */
export const checkOwner = Effect.fnUntraced(function* (state: FoundSite) {
  const { names, site, runtime, bucket, workflows } = state;
  const workers = [site, runtime].flatMap((worker) => worker ?? []);
  const taken = workers.flatMap(({ ours, name }) => (ours ? [] : [`a Worker called ${name}`]));
  if (!workers.some(({ ours }) => ours)) {
    if (bucket !== null) taken.push(`a bucket called ${names.bucket}`);
    if (state.backups) taken.push(`a workflow called ${names.backups}`);
    if (workflows) taken.push(`a workflow called ${names.workflows}`);
  }
  if (taken.length) return yield* new NameTaken({ site: names.site, taken });
});

/** `npx pakshi runtime` puts this binding into a Runtime Worker that the owner uploads themselves. */
const isUploadedByOwner = (worker: FoundWorker | null) =>
  worker?.live?.bindings?.some(({ name, text }) => name === "FOLLOWS_SITE" && text === "true") ??
  false;

export const refuseOwnTool = Effect.fnUntraced(function* ({ names, runtime }: FoundSite) {
  if (isUploadedByOwner(runtime)) return yield* new OwnTool({ site: names.site });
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
  const { site, runtime, bucket } = state;
  yield* refuseOwnTool(state);
  const release = isLive(site) ? site.label.release : undefined;
  if (!isLive(site) || !isLive(runtime) || release === undefined || bucket === null)
    return yield* new NotDeployed({ site: name });
  return { ...state, site, runtime, bucket, release };
});

/**
 * The Runtime of a site that visitors can see, whoever uploads it. `release` is `null` if only the
 * Runtime itself can say which one is live.
 */
export const findRuntime = Effect.fn("findRuntime")(function* (name: string) {
  const state = yield* lookAtSite(name);
  const { site, runtime, bucket } = state;
  if (!isUploadedByOwner(runtime)) return yield* lookAtLiveSite(name);
  if (!site?.live || !runtime?.live || bucket === null)
    return yield* new NotDeployed({ site: name });
  return {
    names: state.names,
    site: { ...site, live: site.live },
    // Its owner may have turned off the address that Cloudflare gives it.
    runtime: {
      ...runtime,
      live: runtime.live,
      url: readText(runtime.live, studioAddressBinding) ?? runtime.url,
    },
    bucket,
    release: null,
  };
});

export type LiveSite = Effect.Success<ReturnType<typeof lookAtLiveSite>>;
