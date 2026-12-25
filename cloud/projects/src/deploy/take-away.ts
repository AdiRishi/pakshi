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

import { stopClock } from "../account/directory.ts";
import { deleteScript } from "../account/scripts.ts";
import { folderOf } from "../builds/store.ts";
import { namesOf, Platform, type Project } from "../platform.ts";
import { lookAt, scriptsOf } from "./look.ts";
import { uploadPlaceholder } from "./placeholder.ts";
import type { Step } from "./step.ts";

/**
 * Shows visitors that there is no site. Everything else stays, so that the project can come back as
 * it was, with the secrets that nobody could give it again.
 */
export const takeOffline = Effect.fn("takeOffline")(function* (project: Project, step: Step) {
  const { site } = yield* lookAt(project);
  const scripts = yield* scriptsOf(project);
  if (site) yield* step("Taking the site offline", uploadPlaceholder(project, scripts.site));
  yield* step("Stopping the clock", stopClock(project.name));
});

/** Deletes everything of a project. What is gone already is no reason to stop. */
export const deleteProject = Effect.fn("deleteProject")(function* (project: Project, step: Step) {
  const scripts = yield* scriptsOf(project);
  const { builds } = yield* Platform;
  const names = yield* namesOf(project);
  yield* step("Stopping the clock", stopClock(project.name));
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
    yield* step("Deleting the files", deleteBucket(names.bucket));
  yield* step("Deleting the builds", deleteFiles(builds, folderOf(project)));
});
