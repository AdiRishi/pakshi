import { siteObjectName } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { Account } from "./account.ts";
import { Cloudflare } from "./client.ts";

/**
 * Cloudflare's own copy of the database of a site's object, as it was some seconds ago. The answer
 * is a ZIP with `main.sqlite`, the file `main.sqlite-wal` that belongs to it, and `BOOKMARK.txt`,
 * which names the moment. The object does nothing for it, so nobody waits, however large it is.
 * An account may start ten of these a minute.
 */
export const exportObject = Effect.fn("exportObject")(function* (namespace: string) {
  const { id } = yield* Account;
  const { open } = yield* Cloudflare;
  return yield* open({
    doing: "copy the site's database",
    permission: "Workers Scripts: Edit",
    method: "GET",
    path: `/accounts/${id}/workers/durable_objects/namespaces/${namespace}/export`,
    query: { durable_object_name: siteObjectName, jurisdiction: "none" },
  });
});
