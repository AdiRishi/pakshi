import {
  deleteBucket,
  deleteDatabase,
  deleteFiles,
  findBucket,
  findDatabase,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { stopClock } from "../account/directory.ts";
import { deleteScript } from "../account/scripts.ts";
import { folderOf } from "../builds/store.ts";
import { dataName, Platform, type Project } from "../platform.ts";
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
  const name = yield* dataName(project);
  yield* step("Stopping the clock", stopClock(project.name));
  yield* step(
    "Deleting the site and its Runtime",
    Effect.forEach(Object.values(scripts), deleteScript, {
      concurrency: "unbounded",
      discard: true,
    }),
  );
  const database = yield* findDatabase(name);
  if (database !== null) yield* step("Deleting the database", deleteDatabase(name, database));
  if ((yield* findBucket(name)) !== null) yield* step("Deleting the files", deleteBucket(name));
  yield* step("Deleting the builds", deleteFiles(builds, folderOf(project)));
});
