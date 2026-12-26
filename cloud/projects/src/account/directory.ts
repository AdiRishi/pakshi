import type { Limits } from "@repo/cloud-contract/limits";
import { directory } from "@repo/cloud-edge/names";
import type { CloudflareError } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { askBinding } from "./bucket-binding.ts";

// What the edge reads. It can take a minute until a change is there, so nobody decides by it whether
// a name or a domain is free: see `claims.ts`.

export class Directory extends Context.Service<
  Directory,
  {
    readonly write: (key: string, value: string) => Effect.Effect<void, CloudflareError>;
    readonly remove: (key: string) => Effect.Effect<void, CloudflareError>;
    /** The rest of each key that starts with `prefix`. */
    readonly list: (prefix: string) => Effect.Effect<readonly string[], CloudflareError>;
  }
>()("@repo/cloud-projects/Directory") {}

/** What the engine uses of the edge's `KVNamespace`. */
export interface DirectoryNamespace {
  readonly put: (key: string, value: string) => Promise<void>;
  readonly delete: (key: string) => Promise<void>;
  readonly list: (options: {
    readonly prefix: string;
    readonly cursor?: string;
  }) => Promise<
    { readonly keys: readonly { readonly name: string }[] } & (
      | { readonly list_complete: true }
      | { readonly list_complete: false; readonly cursor: string }
    )
  >;
}

export const directoryBindingLayer = (namespace: DirectoryNamespace) =>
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
