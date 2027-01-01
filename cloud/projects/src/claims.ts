import { LeftWebhook } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  deleteObject,
  jsonObject,
  listObjects,
  readObject,
  replaceObject,
  writeObject,
} from "./account/bucket.ts";
import { folderOf } from "./builds/store.ts";
import type { Project } from "./platform.ts";

// Who has a name or a domain. This is in the bucket, because everybody sees a change of an object at
// once, and only one of two writers can make a new one. The key-value store of the edge has neither.

const nothing = new Uint8Array();

const Deleted = Schema.Struct({
  project: Schema.String,
  /** `null` if the Runtime couldn't say. */
  webhooks: Schema.NullOr(Schema.Array(LeftWebhook)),
});
const usedName = (name: string) => jsonObject(`used-names/${name}`, Deleted);
/**
 * From now on nobody gets this name, because jobs and runs that still have it can come for months.
 * Deleting a project takes several runs, and only the first one can find out which webhooks stay at
 * its payment providers. So that is written down here, where it outlives the project.
 */
export const useUpName = (name: string, deleted: typeof Deleted.Type) =>
  usedName(name).write(deleted);
/** The deleted project that had this name, or `null`. */
export const findDeleted = (name: string) => usedName(name).read;

const domainsFolder = "domains/";
/** The value is the ID of the project, because two projects can want one name after a restore. */
export const domainKey = (hostname: string) => domainsFolder + hostname;
/** So that a project finds its own without a look at everybody's. */
const ownFolder = (project: Project) => `${folderOf(project)}domains/`;

/** `null` if nobody has it. */
export const hasDomain = Effect.fnUntraced(function* ({ id }: Project, hostname: string) {
  const found = yield* readObject(domainKey(hostname));
  return found === null ? null : new TextDecoder().decode(found.bytes) === id;
});

/** `false` if another project was faster. */
export const claimDomain = Effect.fnUntraced(function* (project: Project, hostname: string) {
  yield* writeObject(ownFolder(project) + hostname, nothing);
  const isNew = yield* replaceObject(
    domainKey(hostname),
    new TextEncoder().encode(project.id),
    null,
  );
  return isNew || (yield* hasDomain(project, hostname)) === true;
});

export const releaseDomain = Effect.fnUntraced(function* (project: Project, hostname: string) {
  yield* deleteObject(domainKey(hostname));
  yield* deleteObject(ownFolder(project) + hostname);
});

/** The ID of the project of each domain, by its hostname. */
export const listClaims = Effect.gen(function* () {
  const claims = yield* Effect.forEach(
    yield* listObjects(domainsFolder),
    ({ key: hostname }) =>
      Effect.map(readObject(domainKey(hostname)), (found) =>
        found ? [[hostname, new TextDecoder().decode(found.bytes)] as const] : [],
      ),
    { concurrency: 16 },
  );
  return new Map(claims.flat());
});

/** Under the project lease, discard traces of lost claims and interrupted removals. */
export const listOwnDomains = Effect.fnUntraced(function* (project: Project, clean = true) {
  const folder = ownFolder(project);
  const owned: string[] = [];
  for (const { key } of yield* listObjects(folder)) {
    if (yield* hasDomain(project, key)) owned.push(key);
    else if (clean) yield* deleteObject(folder + key);
  }
  return owned;
});
