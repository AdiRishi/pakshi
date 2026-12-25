import { directory } from "@repo/cloud-edge/names";
import { Account, call, Cloudflare } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Platform } from "../platform.ts";

// What the edge reads. It can take a minute until a change is there, so nobody decides by it whether
// a name or a domain is free: see `claims.ts`.

const permission = "Workers KV Storage: Edit";

const namespacePath = Effect.gen(function* () {
  const { id } = yield* Account;
  const { directory: namespace } = yield* Platform;
  return `/accounts/${id}/storage/kv/namespaces/${namespace}`;
});

/** `project` is the name that a list shows beside the key. */
const write = Effect.fnUntraced(function* (key: string, value: string, project: string) {
  yield* call({
    doing: `write down ${key}`,
    permission,
    method: "PUT",
    path: `${yield* namespacePath}/bulk`,
    body: [{ key, value, metadata: { project } }],
    answer: Schema.Unknown,
  });
});

const remove = Effect.fnUntraced(function* (key: string) {
  yield* call({
    doing: `forget ${key}`,
    permission,
    method: "DELETE",
    path: `${yield* namespacePath}/values/${encodeURIComponent(key)}`,
    answer: Schema.Unknown,
  });
});

const list = Effect.fnUntraced(function* (prefix: string) {
  const { list } = yield* Cloudflare;
  const keys = yield* list({
    doing: `list what starts with ${prefix}`,
    permission,
    method: "GET",
    path: `${yield* namespacePath}/keys`,
    query: { prefix },
    answer: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        metadata: Schema.optionalKey(Schema.Struct({ project: Schema.String })),
      }),
    ),
  });
  return keys.map(({ name, metadata }) => ({
    name: name.slice(prefix.length),
    project: metadata?.project ?? null,
  }));
});

/** Lets the clock wake a project every minute. Doing it twice changes nothing. */
export const startClock = (project: string) => write(directory.project(project), "1", project);
export const stopClock = (project: string) => remove(directory.project(project));
/** The names of the projects that the clock wakes. */
export const listClockProjects = Effect.map(list(directory.project("")), (keys) =>
  keys.map(({ name }) => name),
);

/** Sends the visitors of a hostname to a project. */
export const connectDomain = (hostname: string, project: string) =>
  write(directory.domain(hostname), project, project);
export const disconnectDomain = (hostname: string) => remove(directory.domain(hostname));
/** All hostnames, each with the name of its project. */
export const listDomains = Effect.map(list(directory.domain("")), (keys) =>
  keys.map(({ name: hostname, project }) => ({ hostname, project })),
);

/** Ends the runs of its workflows that sleep, whenever they wake up. */
export const tellGone = (project: string) => write(directory.gone(project), "1", project);
