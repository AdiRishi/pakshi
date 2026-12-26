import { DeploymentApi } from "@repo/definition/deployment-api";
import { restoringTable, rewindingTable } from "@repo/definition/hosting";
import { sha256 } from "@repo/definition/values";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Redacted from "effect/Redacted";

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

/** What hasn't finished yet, if the records aren't whole or don't fit the site because of it. */
const findUnfinished = Effect.gen(function* () {
  if (yield* hasTable(restoringTable)) return "restore";
  if (!(yield* hasTable(rewindingTable))) return null;
  const { sql } = yield* Database;
  const earlier = yield* sql`SELECT 1 FROM ${sql(rewindingTable)}`;
  return earlier.length > 0 ? "rewind" : null;
}).pipe(Effect.orDie);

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
    .handle("ask", ({ payload }) => ask(payload.batch))
    .handle("now", () =>
      Effect.gen(function* () {
        const { storage, key } = yield* SiteObject;
        const at = yield* Clock.currentTimeMillis;
        const unfinished = yield* findUnfinished;
        return {
          bookmark: yield* Effect.promise(() => storage.getCurrentBookmark()),
          at,
          unfinished,
          key: yield* Effect.promise(() => sha256(Redacted.value(key))),
        };
      }),
    )
    .handle("momentAt", ({ query }) => momentAt(query.at))
    .handle("goTo", ({ payload }) => goTo(payload.bookmark)),
);
