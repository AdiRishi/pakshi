import {
  deleteBucket,
  deleteDatabase,
  deleteFiles,
  deleteVectors,
  findBucket,
  findDatabase,
  findVectors,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { stopClock, tellGone } from "../account/directory.ts";
import { deleteScript } from "../account/scripts.ts";
import { folderOf } from "../builds/store.ts";
import { useUpName } from "../claims.ts";
import { removeAllDomains } from "../domains.ts";
import { Later } from "../outcome.ts";
import { namesOf, Platform, type Project } from "../platform.ts";
import { type Found, scriptsOf } from "./look.ts";
import { uploadPlaceholder } from "./placeholder.ts";
import type { Step } from "./step.ts";

/**
 * Shows visitors that there is no site. Everything else stays, so that the project can come back as
 * it was, with the secrets that nobody could give it again.
 */
export const takeOffline = Effect.fn("takeOffline")(function* (
  project: Project,
  step: Step,
  { site }: Found,
) {
  const scripts = yield* scriptsOf(project);
  if (site) yield* step("Taking the site offline", uploadPlaceholder(project, scripts.site));
  yield* step("Stopping the clock", stopClock(project.name));
});

/** Cloudflare deletes a large folder after its answer, and each look at it is a request. */
const patience = "10 seconds";
const orLater = <E, R>(deletion: Effect.Effect<boolean, E, R>) =>
  Effect.filterOrFail(
    deletion,
    (isDone) => isDone,
    () => new Later({ reason: "Cloudflare still deletes the files." }),
  );

/** Deletes everything of a project. What is gone already is no reason to stop. */
export const deleteProject = Effect.fn("deleteProject")(function* (project: Project, step: Step) {
  const scripts = yield* scriptsOf(project);
  const { builds } = yield* Platform;
  const names = yield* namesOf(project);
  // First, so that the name stays used if this stops halfway and nobody goes on.
  yield* step("Keeping the name from others", useUpName(project.name));
  yield* step("Ending its workflows", tellGone(project.name));
  yield* step("Stopping the clock", stopClock(project.name));
  yield* step("Removing the domains", removeAllDomains(project));
  yield* step(
    "Deleting the site and its Runtime",
    Effect.forEach(Object.values(scripts), deleteScript, {
      concurrency: "unbounded",
      discard: true,
    }),
  );
  const database = yield* findDatabase(names.database);
  if (database !== null)
    yield* step("Deleting the database", deleteDatabase(names.database, database));
  const searchDatabase = yield* findDatabase(names.searchDatabase);
  if (searchDatabase !== null) {
    yield* step(
      "Deleting the search",
      Effect.flatMap(findVectors(names.mark), (indexes) =>
        Effect.forEach(indexes, deleteVectors, { discard: true }),
      ),
    );
    // Its database goes last, because it says that there can be indexes.
    yield* deleteDatabase(names.searchDatabase, searchDatabase);
  }
  if ((yield* findBucket(names.bucket)) !== null)
    yield* step("Deleting the files", orLater(deleteBucket(names.bucket, patience)));
  yield* step("Deleting the builds", orLater(deleteFiles(builds, folderOf(project), patience)));
});
