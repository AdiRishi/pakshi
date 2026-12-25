import { Database } from "@repo/module/runtime";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { waitForExport } from "../../src/index.ts";

beforeEach(async () => {
  await env.DB.prepare("CREATE TABLE seats (id INTEGER) STRICT").run();
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** D1 while it refuses every query for the same reason, for so many seconds. */
function refusingFor(seconds: number, reason: string) {
  const until = Date.now() + seconds * 1000;
  const refuse =
    <A>(query: () => Promise<A>) =>
    async () => {
      if (Date.now() < until) throw new Error(`D1_ERROR: ${reason}`);
      return query();
    };
  const prepare = env.DB.prepare.bind(env.DB);
  const batch = env.DB.batch.bind(env.DB);
  vi.spyOn(env.DB, "prepare").mockImplementation((text) => {
    const statement = prepare(text);
    return Object.assign(statement, {
      bind: () => env.DB.prepare(text),
      all: refuse(statement.all.bind(statement)),
    });
  });
  vi.spyOn(env.DB, "batch").mockImplementation((statements) => refuse(() => batch(statements))());
}

/** What comes of a read, a write and a batch that visitors send at the same moment. */
const visit = () =>
  Effect.gen(function* () {
    const { sql, batch } = yield* Database;
    const results = yield* Effect.all(
      [
        sql`SELECT 1`,
        sql`INSERT INTO seats VALUES (1)`,
        batch([sql`INSERT INTO seats VALUES (2)`, sql`INSERT INTO seats VALUES (3)`]),
      ],
      { concurrency: "unbounded", mode: "result" },
    );
    return results.map(({ _tag }) => _tag);
  }).pipe(Effect.provide(Database.layer(waitForExport(env.DB))), Effect.runPromise);

const exporting = "Currently processing a long-running export.";

it("answers visitors when an export is over, and saves each booking once", async () => {
  refusingFor(5, exporting);
  const visits = visit();
  await vi.advanceTimersByTimeAsync(6000);
  expect(await visits).toEqual(["Success", "Success", "Success"]);
  const { results } = await env.DB.prepare("SELECT id FROM seats ORDER BY id").all();
  expect(results).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
});

it("stops waiting for an export that takes too long", async () => {
  refusingFor(60, exporting);
  const visits = visit();
  await vi.advanceTimersByTimeAsync(12_000);
  expect(await visits).toEqual(["Failure", "Failure", "Failure"]);
});

it("never sends a query again that failed for another reason", async () => {
  refusingFor(1, "Network connection lost.");
  expect(await visit()).toEqual(["Failure", "Failure", "Failure"]);
});
