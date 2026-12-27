import { nothingToPreview } from "@repo/cloud-contract/preview";
import { addressAt } from "@repo/cloud-contract/project-name";
import { entrypoints, newPreviewName, scriptNames } from "@repo/cloud-edge/names";
import {
  type BuildManifest,
  openPage,
  partsOfVersion,
  siteBindings,
  testRelease,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { deleteObject, jsonObject } from "../account/bucket.ts";
import { deleteScript, uploadScript } from "../account/scripts.ts";
import { runtimeForBuild } from "../builds/runtimes.ts";
import { folderOf, readBuild } from "../builds/store.ts";
import { holding } from "../lease.ts";
import { ProjectRefused } from "../outcome.ts";
import { Platform, type Project } from "../platform.ts";
import { checkBuild } from "./check-build.ts";
import { orCantStart } from "./deploy-release.ts";
import type { SiteLabel } from "./labels.ts";
import { lookAt, seenIn } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { uploadOf } from "./runtime-script.ts";
import { settingsOf, siteScript, uploadFiles, versionOf } from "./site-script.ts";
import { edgeOf } from "./to-edge.ts";

/** What the bucket knows of a project's preview, so that everything that ends it can find it. */
const Placed = Schema.Struct({
  /** Of its script, and the start of its address. */
  name: Schema.String,
  build: Schema.String,
});
const placeOf = (project: Project) => `${folderOf(project)}preview`;
const fileOf = (project: Project) => jsonObject(placeOf(project), Placed);

/** `null` if the project has none. */
export const findPreview = (project: Project) => fileOf(project).read;

const scriptOf = (name: string) =>
  Effect.map(Platform, ({ prefix, previews }) => ({
    namespace: previews,
    name: scriptNames.site(prefix, name),
  }));
/** Where people find a preview. */
export const addressOf = (name: string) =>
  Effect.map(Platform, ({ sitesDomain }) => addressAt(name, sitesDomain));

/** What a project is now, for a record that should say the same. */
export const findLive = Effect.fn("findLive")(function* (project: Project) {
  const { site, runtime, mark } = yield* lookAt(project);
  const preview = yield* findPreview(project);
  return seenIn(site, runtime, mark, preview && (yield* addressOf(preview.name)));
});

/**
 * It has no secret, no workflows, and only the door of the Runtime that changes nothing. No Runtime
 * is bound to it, so nobody can run a handler of the build.
 */
const previewSettings = Effect.fnUntraced(function* (
  project: Project,
  { definition }: BuildManifest,
) {
  const toEdge = yield* edgeOf(project);
  return settingsOf((release, version) =>
    siteBindings(definition, {
      PAKSHI: toEdge(entrypoints.previewToRuntime, { release }),
      WORKFLOWS: null,
      PREVIEW: { type: "plain_text", text: "yes" },
      VERSION: { type: "json", json: { id: version } },
    }),
  );
});

/**
 * The record of a preview is elsewhere. Both of these run while nobody else changes the project, so
 * the record and Cloudflare always say the same. If one rejects, `putPreview` does as well.
 */
export interface PreviewRecord {
  /** Before anything is there. */
  readonly claim: () => Promise<void>;
  /** Once the build is at its address. */
  readonly note: (address: string) => Promise<void>;
}

const place = Effect.fnUntraced(function* (project: Project, build: string, record: PreviewRecord) {
  const { site, runtime } = yield* lookAt(project);
  if (!site || !runtime)
    return yield* new ProjectRefused({ reason: nothingToPreview(project.name) });
  const manifest = yield* readBuild(project, build);
  const { pakshi } = partsOfVersion(runtime.runtime);
  const candidate = yield* runtimeForBuild(project, pakshi, manifest);
  yield* checkBuild(manifest, candidate, site, []);
  if (candidate.version !== runtime.runtime)
    return yield* new ProjectRefused({
      reason: `This build of ${project.name} has other modules than the live site, and a preview works with those. Deploy it instead.`,
    });
  // The live Runtime isn't bound to one, and only a deployment starts another Runtime.
  if (manifest.definition.search && runtime.search !== "yes")
    return yield* new ProjectRefused({
      reason: `The live site of ${project.name} has no search yet, so a preview can't show one. Deploy the search first.`,
    });
  const open = yield* openRuntime(project);
  const settings = yield* previewSettings(project, manifest);
  const label: SiteLabel = {
    project: project.id,
    build,
    runtime: pakshi,
    worker: uploadOf(runtime),
    release: yield* open().prepare(manifest.definition),
    format: manifest.definition.format,
    settings: settings.settings,
  };

  yield* Effect.promise(() => record.claim());
  const before = yield* findPreview(project);
  const name = before?.name ?? newPreviewName(project.name);
  // Before the script, because nobody would find one that isn't written down.
  if (!before) yield* fileOf(project).write({ name, build });
  const script = yield* scriptOf(name);
  const { script: content, rules } = yield* siteScript(project, manifest, settings, label);
  const proof = yield* uploadFiles(project, script, manifest, null);
  yield* orCantStart(
    uploadScript(script, { ...content, assets: { proof, workerFirst: false, rules } }),
  );
  if (before) yield* fileOf(project).write({ name, build });
  const address = yield* addressOf(name);
  yield* Effect.promise(() => record.note(address));
  return { address, label };
});

/** Waits until the build answers, and says what is wrong with it, or `null`. */
const findProblem = (address: string, label: SiteLabel) =>
  testRelease({
    version: versionOf(label),
    release: label.release,
    open: openPage(address),
  }).pipe(
    Effect.as(null),
    Effect.catchTags({
      SiteCrashed: () =>
        Effect.succeed(
          "It can't show its pages. Often a page reads a secret, and a preview has none.",
        ),
      NoAnswer: () =>
        Effect.succeed("It didn't answer in time. Open the address again in a minute."),
    }),
  );

/** Ends once the project's preview is over or shows another build. The address then never answers. */
const waitUntilReplaced = (project: Project, build: string) =>
  findPreview(project).pipe(
    Effect.delay("3 seconds"),
    Effect.repeat({ until: (found) => found?.build !== build }),
    Effect.as("Somebody ended it, or put another build there."),
  );

/**
 * Shows a build beside the live site, with the live data. A project has one preview, which keeps its
 * address until it ends. With a `problem` it is there all the same.
 */
export const putPreview = Effect.fn("putPreview")(function* (
  project: Project,
  build: string,
  record: PreviewRecord,
) {
  const { address, label } = yield* holding(project, place(project, build, record));
  // Without holding the project, because it can take a minute, and a suspension must not wait for it.
  const problem = yield* Effect.raceFirst(
    findProblem(address, label),
    waitUntilReplaced(project, build),
  );
  return { address, problem };
});

/** For work that holds the project already. */
export const removePreview = Effect.fnUntraced(function* (
  project: Project,
  { name }: Pick<typeof Placed.Type, "name">,
) {
  yield* deleteScript(yield* scriptOf(name));
  yield* deleteObject(placeOf(project));
});

/**
 * Also for a project that has no preview. The next one gets another address. `isOver` runs while
 * nobody else changes the project, and with `false` the preview stays.
 */
export const endPreview = Effect.fn("endPreview")(
  (project: Project, isOver: () => Promise<boolean>) =>
    holding(
      project,
      Effect.gen(function* () {
        const found = (yield* Effect.promise(() => isOver())) ? yield* findPreview(project) : null;
        if (found) yield* removePreview(project, found);
        return {};
      }),
    ),
);
