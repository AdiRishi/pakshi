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

const write = Effect.fnUntraced(function* (key: string, value: string) {
  yield* call({
    doing: `write down ${key}`,
    permission,
    method: "PUT",
    path: `${yield* namespacePath}/bulk`,
    body: [{ key, value }],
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
    answer: Schema.Array(Schema.Struct({ name: Schema.String })),
  });
  return keys.map(({ name }) => name.slice(prefix.length));
});

/** Lets the runs of a project's workflows go on, or wait. Doing it twice changes nothing. */
export const tellOnline = (project: string) => write(directory.online(project), "1");
export const tellOffline = (project: string) => remove(directory.online(project));
export const listOnline = list(directory.online(""));

/** Sends the visitors of a hostname to a project. */
export const connectDomain = (hostname: string, project: string) =>
  write(directory.domain(hostname), project);
export const disconnectDomain = (hostname: string) => remove(directory.domain(hostname));
/** All hostnames that lead to a project. */
export const listDomains = list(directory.domain(""));

/** Ends the runs of its workflows that sleep, whenever they wake up. */
export const tellGone = (project: string) => write(directory.gone(project), "1");
