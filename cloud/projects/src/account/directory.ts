import type { KVNamespace } from "@cloudflare/workers-types";
import type { Limits } from "@repo/cloud-contract/limits";
import { directory } from "@repo/cloud-edge/names";
import { Account, at, Cloudflare, type CloudflareFailure } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Platform } from "../platform.ts";
import { askBinding } from "./bucket-binding.ts";

// What the edge reads. It can take a minute until a change is there, so nobody decides by it whether
// a name or a domain is free: see `claims.ts`.

export class Directory extends Context.Service<
  Directory,
  {
    readonly write: (key: string, value: string) => Effect.Effect<void, CloudflareFailure>;
    readonly remove: (key: string) => Effect.Effect<void, CloudflareFailure>;
    /** The rest of each key that starts with `prefix`. */
    readonly list: (prefix: string) => Effect.Effect<readonly string[], CloudflareFailure>;
  }
>()("@repo/cloud-projects/Directory") {}

const permission = "Workers KV Storage: Edit";

/** Reaches it from anywhere, through Cloudflare's API. */
export const directoryOverApiLayer = Layer.effect(
  Directory,
  Effect.gen(function* () {
    const { id } = yield* Account;
    const { directory: namespace } = yield* Platform;
    const api = yield* Cloudflare;
    const path = at`/accounts/${id}/storage/kv/namespaces/${namespace}`;
    return {
      write: (key, value) =>
        Effect.asVoid(
          api.call({
            doing: `write down ${key}`,
            permission,
            method: "PUT",
            path: at`${path}/bulk`,
            body: [{ key, value }],
            answer: Schema.Unknown,
          }),
        ),
      remove: (key) =>
        Effect.asVoid(
          api.call({
            doing: `forget ${key}`,
            permission,
            method: "DELETE",
            path: at`${path}/values/${key}`,
            answer: Schema.Unknown,
          }),
        ),
      list: (prefix) =>
        Effect.map(
          api.list({
            doing: `list what starts with ${prefix}`,
            permission,
            method: "GET",
            path: at`${path}/keys`,
            query: { prefix },
            answer: Schema.Array(Schema.Struct({ name: Schema.String })),
          }),
          (keys) => keys.map(({ name }) => name.slice(prefix.length)),
        ),
    };
  }),
);

/** Reaches it through the binding of a Worker. */
export const directoryBindingLayer = (namespace: KVNamespace) =>
  Layer.succeed(Directory, {
    write: (key, value) => askBinding(`write down ${key}`, () => namespace.put(key, value)),
    remove: (key) => askBinding(`forget ${key}`, () => namespace.delete(key)),
    list: Effect.fnUntraced(function* (prefix) {
      const found: string[] = [];
      let cursor: string | undefined;
      do {
        const page = yield* askBinding(`list what starts with ${prefix}`, () =>
          namespace.list({ prefix, ...(cursor !== undefined && { cursor }) }),
        );
        found.push(...page.keys.map(({ name }) => name.slice(prefix.length)));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor !== undefined);
      return found;
    }),
  });

const write = (key: string, value: string) => Directory.use((all) => all.write(key, value));
const remove = (key: string) => Directory.use((all) => all.remove(key));
const list = (prefix: string) => Directory.use((all) => all.list(prefix));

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

export const tellLimits = (limits: Limits) => write(directory.limits, JSON.stringify(limits));

/** Ends the runs of its workflows that sleep, whenever they wake up. */
export const tellGone = (project: string) => write(directory.gone(project), "1");
