import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { openCloudSite } from "../../src/index.ts";

it("reports an ended deploy key to the CLI when deployment is refused", async () => {
  const client = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({ _tag: "DeployKeyRefused", reason: "ended" }, { status: 403 }),
      ),
    ),
  );
  const deploy = Effect.gen(function* () {
    const cloud = yield* openCloudSite("https://cloud.example", Redacted.make("ended-key"));
    return yield* cloud.project.deploy({
      params: { project: "walks" },
      payload: { build: "a".repeat(32) },
    });
  });
  const failure = await Effect.runPromise(
    deploy.pipe(Effect.provideService(HttpClient.HttpClient, client), Effect.flip),
  );
  expect(failure).toMatchObject({ _tag: "DeployKeyRefused", reason: "ended" });
});
