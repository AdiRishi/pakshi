import {
  deleteBucket,
  deleteFiles,
  deleteSearchInstance,
  findBucket,
  findSearchInstances,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { tellOffline, tellGone } from "../account/directory.ts";
import { deleteScript } from "../account/scripts.ts";
import { previewIds } from "../builds/previews.ts";
import { folderOf } from "../builds/store.ts";
import { findDeleted, useUpName } from "../claims.ts";
import { removeAllDomains } from "../domains.ts";
import { Later } from "../outcome.ts";
import { releaseBucket, namesOf, Platform, type Project } from "../platform.ts";
import { deleteSource } from "../source.ts";
import { type Found, scriptsOf } from "./look.ts";
import { uploadPlaceholder } from "./placeholder.ts";
import { removePreview } from "./preview.ts";
import { openRuntime } from "./runtime-client.ts";
import type { Step, WantedOffline } from "./step.ts";

/** Without the site, its preview must not be there either. */
const takePreviewAway = Effect.fnUntraced(function* (project: Project, step: Step) {
  for (const id of yield* previewIds(project))
    yield* step("Ending a preview", removePreview(project, id));
});

/**
 * Shows visitors that there is no site. Everything else stays, so that the project can come back as
 * it was, with the secrets that nobody could give it again. The script says when the data goes.
 */
export const takeOffline = Effect.fn("takeOffline")(function* (
  project: Project,
  { goesAt }: WantedOffline,
  step: Step,
  { site, runtime, mark }: Found,
) {
  const scripts = yield* scriptsOf(project);
  if (site || (mark?.goesAt ?? null) !== goesAt)
    yield* step(
      "Taking the site offline",
      uploadPlaceholder(project, scripts.site, {
        ...(mark?.release !== undefined && { release: mark.release }),
        ...(goesAt !== null && { goesAt }),
      }),
    );
  yield* takePreviewAway(project, step);
  yield* step("Letting its workflows wait", tellOffline(project.name));
  if (runtime)
    yield* step(
      "Letting its jobs wait",
      (yield* openRuntime(project))().rest.pipe(
        // Visitors get no site by now. But its object wakes by itself, so somebody has to ask again.
        Effect.tapError((error) => Effect.logError(`${project.name} can't rest`, error)),
        Effect.mapError(() => new Later({ reason: "The site is offline, and its jobs go on." })),
      ),
    );
});

/** Cloudflare deletes a large folder after its answer, and each look at it is a request. */
const patience = "10 seconds";
const orLater = <E, R>(deletion: Effect.Effect<boolean, E, R>) =>
  Effect.filterOrFail(
    deletion,
    (isDone) => isDone,
    () => new Later({ reason: "Cloudflare still deletes the files." }),
  );

/** Lets the Runtime delete its webhooks. `null` if it can't say whether there are any. */
const disconnect = Effect.fnUntraced(function* (project: Project, { runtime }: Found) {
  if (!runtime) return [];
  const open = yield* openRuntime(project);
  return yield* open().disconnect.pipe(
    // Whatever is wrong with the Runtime, the project has to go.
    Effect.catchTags({
      TimeoutError: () => Effect.succeed(null),
      NoAnswer: () => Effect.succeed(null),
      RuntimeFailed: () => Effect.succeed(null),
      DefinitionRefused: () => Effect.succeed(null),
    }),
  );
});

/**
 * Deletes everything of a project. What is gone already is no reason to stop. Answers with the
 * webhooks that stay at payment providers, or `null` if the project's Runtime couldn't say.
 */
export const deleteProject = Effect.fn("deleteProject")(function* (
  project: Project,
  step: Step,
  found: Found,
) {
  const scripts = yield* scriptsOf(project);
  const { builds } = yield* Platform;
  const names = yield* namesOf(project);
  const before = yield* findDeleted(project.name);
  const webhooks =
    before?.project === project.id
      ? before.webhooks
      : yield* step("Looking for webhooks at payment providers", disconnect(project, found));
  // Before anything goes, so that the name stays used if this stops halfway and nobody goes on.
  if (before === null)
    yield* step(
      "Keeping the name from others",
      useUpName(project.name, { project: project.id, webhooks }),
    );
  yield* step("Ending its workflows", tellGone(project.name));
  yield* step("Letting its workflows wait", tellOffline(project.name));
  yield* step("Removing the domains", removeAllDomains(project));
  yield* takePreviewAway(project, step);
  // The database is in the object of the Runtime's script, and Cloudflare deletes it with that.
  yield* step(
    "Deleting the site, its Runtime and the database",
    Effect.forEach(Object.values(scripts), deleteScript, {
      concurrency: "unbounded",
      discard: true,
    }),
  );
  const indexes = yield* findSearchInstances(names.mark);
  if (indexes.length)
    yield* step(
      "Deleting the search",
      Effect.forEach(indexes, (name) => deleteSearchInstance(name, names.mark), { discard: true }),
    );
  if ((yield* findBucket(names.bucket)) !== null)
    yield* step("Deleting the files", orLater(deleteBucket(names.bucket, patience)));
  yield* releaseBucket(project.id, null);
  yield* step("Deleting the source", deleteSource(project));
  yield* step("Deleting the builds", orLater(deleteFiles(builds, folderOf(project), patience)));
  return webhooks;
});
