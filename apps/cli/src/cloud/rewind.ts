import { randomUUID } from "node:crypto";

import { Refused } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";

import type { CloudProject } from "./site.ts";
import { waitUntilDone } from "./wait.ts";

/**
 * Takes the records of a project back. Gives the moment that they are from, and the one that brings
 * today's again.
 */
export const rewindOnCloud = Effect.fnUntraced(function* (project: CloudProject, to: Date) {
  const { cloud, params, name } = project;
  const id = randomUUID();
  yield* cloud.data.rewind({ params, payload: { id, to } });
  const { rewind } = yield* waitUntilDone(project);
  if (rewind?.id !== id)
    return yield* new Refused({
      reason: `Somebody else took the records of ${name} back after this command did. \`npx pakshi status\` shows to when.`,
    });
  if (rewind.undo) return { at: rewind.to, undo: rewind.undo };
  return yield* new Refused({
    reason: rewind.doneAt
      ? `The records of ${name} are as they were before. ${rewind.problem}`
      : `${name} went offline before its records could go back. They go back once it is online again.`,
  });
});
