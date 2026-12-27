import { previewName } from "@repo/cloud-edge/names";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject, listObjects } from "../account/bucket.ts";
import type { Project } from "../platform.ts";
import { folderOf } from "./store.ts";

export const mostPreviews = 10;

export const environment = (id: string) => ({ id, name: previewName(id) });

const folder = (project: Project) => folderOf(project) + "previews/";
export const claimKey = (project: Project, id: string) => folder(project) + id;
export const claimOf = (project: Project, id: string) =>
  jsonObject(claimKey(project, id), Schema.String);

/** A claim pins its build before the first upload and until teardown finishes. */
export const previewIds = (project: Project) =>
  Effect.map(listObjects(folder(project)), (claims) => claims.map(({ key }) => key));
