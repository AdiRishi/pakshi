import { DeploymentApi, OrderRefused } from "@repo/definition/deployment-api";
import { restoringTable } from "@repo/definition/hosting";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { SiteObject } from "../bindings.ts";
import { hasTable } from "../has-table.ts";

type Value = string | number | null;

const ask = Effect.fnUntraced(function* (
  batch: readonly { readonly sql: string; readonly params?: readonly Value[] }[],
) {
  const { storage } = yield* SiteObject;
  return storage.transactionSync(() =>
    batch.map(({ sql, params = [] }) => [...storage.sql.exec(sql, ...params).raw<Value[]>()]),
  );
});

/**
 * A key for a restore fills a new site, and it still works for some minutes afterwards. The restore
 * is over once visitors get a release with its records. Until then a command that stopped, or whose
 * last answer got lost, can go on with it, also if the site's code had to be repaired in between.
 */
const refuseAfterRestore = Effect.fnUntraced(function* (authorization = "") {
  if (!authorization.startsWith("Bearer restore.")) return;
  if (!(yield* hasTable("pakshi_releases")) || (yield* hasTable(restoringTable))) return;
  const { sql } = yield* Database;
  const [waits] = yield* sql`SELECT 1 FROM pakshi_restores WHERE restored_at >
    (SELECT coalesce(max(live_at), 0) FROM pakshi_releases)`;
  if (waits) return;
  return yield* new OrderRefused({
    refused: "No restore into this site is under way, so this key can't use its database.",
  });
});

const gone = HttpServerResponse.text("The database has no history of that time.", { status: 410 });

const momentAt = Effect.fnUntraced(function* (at: number) {
  const { storage } = yield* SiteObject;
  return yield* Effect.tryPromise(() => storage.getBookmarkForTime(at)).pipe(
    Effect.map((bookmark) => HttpServerResponse.jsonUnsafe({ bookmark })),
    Effect.orElseSucceed(() => gone),
  );
});

const goTo = Effect.fnUntraced(function* (bookmark: string) {
  const { storage, restart } = yield* SiteObject;
  yield* Effect.promise(() => storage.onNextSessionRestoreBookmark(bookmark));
  // The next request finds the database of that moment.
  yield* Effect.sync(restart);
});

export const databaseCalls = HttpApiBuilder.group(DeploymentApi, "database", (calls) =>
  calls
    .handle("ask", ({ payload, request }) =>
      Effect.andThen(refuseAfterRestore(request.headers["authorization"]), ask(payload.batch)).pipe(
        Effect.catchTag("SqlError", Effect.die),
      ),
    )
    .handle("now", () =>
      Effect.gen(function* () {
        const { storage } = yield* SiteObject;
        const at = yield* Clock.currentTimeMillis;
        return { bookmark: yield* Effect.promise(() => storage.getCurrentBookmark()), at };
      }),
    )
    .handle("momentAt", ({ query }) => momentAt(query.at))
    .handle("goTo", ({ payload }) => goTo(payload.bookmark)),
);
