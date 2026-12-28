import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "vitest";

import { backupCalls } from "../../src/index.ts";

/** Asks a Runtime that gives these answers, the last one again and again, until the client is done. */
const askFor = (...answers: readonly (() => Response)[]) => {
  let asked = 0;
  const answer = async () => (answers[asked++] ?? answers.at(-1) ?? Response.error)();
  const calls = backupCalls({
    who: "Pakshi's Runtime",
    url: "https://runtime.example",
    headers: Effect.succeed({ Authorization: "Bearer key" }),
  });
  return Effect.gen(function* () {
    const asking = yield* Effect.forkChild(Effect.result(calls.knownFiles(["one", "two"])));
    while (!asking.pollUnsafe()) {
      yield* Effect.promise(() => new Promise(setImmediate));
      yield* TestClock.adjust("250 millis");
    }
    return yield* Fiber.join(asking);
  }).pipe(
    Effect.provide([FetchHttpClient.layer, TestClock.layer()]),
    Effect.provideService(FetchHttpClient.Fetch, answer),
    Effect.runPromise,
  );
};

const older = () => new Response("Not found", { status: 404 });

it("asks again while an older Runtime answers, which doesn't know the call", async () => {
  const cloudflares = () => new Response("<html>", { status: 500 });
  const files = [{ key: "one", bytes: 5, sha256: null }];
  const newer = () => Response.json(files);
  expect(await askFor(older, cloudflares, newer)).toMatchObject({ success: files });
});

it("gives up after a while if only an older Runtime answers", async () => {
  expect(await askFor(older)).toMatchObject({
    failure: { _tag: "NoAnswer", last: "HTTP 404" },
  });
});

it("says at once why the Runtime refused or failed", async () => {
  const refusing = () => Response.json({ refused: "There is no room." }, { status: 422 });
  expect(await askFor(refusing)).toMatchObject({
    failure: { _tag: "DefinitionRefused", reason: "There is no room." },
  });
  expect(await askFor(() => new Response("It broke.", { status: 500 }))).toMatchObject({
    failure: { _tag: "RuntimeFailed", detail: "It broke." },
  });
});
