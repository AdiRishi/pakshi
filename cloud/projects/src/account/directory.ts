import { directory } from "@repo/cloud-edge/contract";
import { Account, call, Cloudflare } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Platform } from "../platform.ts";

const permission = "Workers KV Storage: Edit";

const namespacePath = Effect.gen(function* () {
  const { id } = yield* Account;
  const { directory: namespace } = yield* Platform;
  return `/accounts/${id}/storage/kv/namespaces/${namespace}`;
});

/** The names of the projects that the clock wakes. */
export const listClockProjects = Effect.gen(function* () {
  const { list } = yield* Cloudflare;
  const prefix = directory.project("");
  const keys = yield* list({
    doing: "list the projects of the clock",
    permission,
    method: "GET",
    path: `${yield* namespacePath}/keys`,
    query: { prefix },
    answer: Schema.Array(Schema.Struct({ name: Schema.String })),
  });
  return keys.map(({ name }) => name.slice(prefix.length));
});

const changeClock = (method: "PUT" | "DELETE") =>
  Effect.fnUntraced(function* (project: string) {
    yield* call({
      doing: `tell the clock about ${project}`,
      permission,
      method,
      path: `${yield* namespacePath}/values/${encodeURIComponent(directory.project(project))}`,
      ...(method === "PUT" && { body: new TextEncoder().encode("1") }),
      answer: Schema.Unknown,
    });
  });
/** Lets the clock wake a project every minute. Doing it twice changes nothing. */
export const startClock = changeClock("PUT");
export const stopClock = changeClock("DELETE");
