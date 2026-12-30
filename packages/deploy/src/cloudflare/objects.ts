import { exportNamespace } from "@distilled.cloud/cloudflare/unstable/durable_objects";
import { siteObjectName } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { Account } from "./account.ts";
import { Cloudflare } from "./client.ts";

/** Cloudflare says so for a moment that its own copy doesn't have yet. */
const notYet = 409;

/**
 * Cloudflare's own copy of the database of a site's object, as it was at a bookmark. The answer is
 * a ZIP with `main.sqlite`, the file `main.sqlite-wal` that belongs to it, and `BOOKMARK.txt`. The
 * object does nothing for it, so nobody waits, however large it is.
 *
 * Cloudflare's copy is behind the object: on 26 Dec 2026 by seconds while somebody wrote, and by
 * more than half a minute after the last write. So a bookmark of now gives `null` for a while,
 * which was two minutes when it was measured. An account may start ten exports a minute, and one
 * that isn't ready counts.
 */
export const exportObject = Effect.fn("exportObject")(function* (
  namespace: string,
  bookmark: string,
) {
  const { id } = yield* Account;
  const { open } = yield* Cloudflare;
  return yield* open({
    doing: "copy the site's database",
    permission: "Workers Scripts: Edit",
    operation: exportNamespace({
      accountId: id,
      id: namespace,
      durableObjectName: siteObjectName,
      jurisdiction: "none",
      bookmark,
    }),
    once: true,
  }).pipe(
    Effect.catchIf(
      (error) => error._tag === "CloudflareError" && error.status === notYet,
      () => Effect.succeed(null),
    ),
  );
});
