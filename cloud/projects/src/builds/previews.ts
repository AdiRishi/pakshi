import { previewName } from "@repo/cloud-edge/names";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject, listObjects } from "../account/bucket.ts";
import type { Project } from "../platform.ts";

export const mostPreviews = 10;

export const environment = (id: string) => ({ id, name: previewName(id) });

const claims = "preview-claims/";
const folder = (project: Project) => claims + project.id + "/";
export const claimKey = (project: Project, id: string) => folder(project) + id;
export const claimOf = (project: Project, id: string) =>
  jsonObject(claimKey(project, id), Schema.String);

/** A claim pins its build before the first upload and until teardown finishes. */
export const previewIds = (project: Project) =>
  Effect.map(listObjects(folder(project)), (claims) => claims.map(({ key }) => key));

/** Reconciliation also needs claims left by a deployment that never uploaded a Worker. */
export const allPreviews = Effect.map(listObjects(claims), (listed) =>
  listed.map(({ key }) => {
    const split = key.indexOf("/");
    return { id: key.slice(0, split), preview: key.slice(split + 1) };
  }),
);
