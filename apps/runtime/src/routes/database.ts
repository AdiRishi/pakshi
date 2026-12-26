import { DeploymentApi, OrderRefused } from "@repo/definition/deployment-api";
import { restoringTable } from "@repo/definition/hosting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { SiteObject } from "../bindings.ts";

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
 * A key for a restore fills a database that is empty or half filled. Once the restore is over, it
 * runs nothing any more, although it still works for some minutes.
 */
const refuseAfterRestore = Effect.fnUntraced(function* (authorization = "") {
  if (!authorization.startsWith("Bearer restore.")) return;
  const { storage } = yield* SiteObject;
  const tables = storage.sql
    .exec<{ name: string }>(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'`,
    )
    .toArray();
  if (tables.length === 0 || tables.some(({ name }) => name === restoringTable)) return;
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
      Effect.andThen(
        refuseAfterRestore(request.headers["authorization"]),
        Effect.orDie(ask(payload.batch)),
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
