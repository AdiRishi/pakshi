import type { HandleMessage, Json } from "@repo/definition";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Call } from "./calls/call.ts";

/** The site's own code failed, or couldn't be reached. */
export class SiteFailed extends Schema.TaggedError<SiteFailed, { readonly brand: unique symbol }>(
  "@repo/runtime/SiteFailed",
)("SiteFailed", { handler: Schema.String, message: Schema.String }) {}

const Answer = Schema.Union([
  Schema.Struct({ ok: Schema.Json }),
  Schema.Struct({ failed: Schema.String }),
]);

/** Runs a handler from the site's `src/handlers`, or a function of a provider that it brings. */
export class Site extends Context.Service<
  Site,
  { readonly run: (handler: string, input: Json) => Effect.Effect<Json, SiteFailed, Call> }
>()("@repo/runtime/Site") {
  /** `secret` proves to the site that Pakshi is asking, because its address is public. */
  static readonly layer = (send: (request: Request) => Promise<Response>, secret: string) =>
    Layer.succeed(Site, {
      run: Effect.fn("Site.run")(function* (handler, input) {
        const { run } = yield* Call;
        const failed = (message: string) => new SiteFailed({ handler, message });
        const text = yield* Effect.tryPromise({
          try: async () => {
            const response = await send(
              new Request("https://site/pakshi/handle", {
                method: "POST",
                headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
                body: JSON.stringify({ handler, input, run } satisfies HandleMessage),
              }),
            );
            if (!response.ok) throw new Error(`It answered ${response.status}.`);
            return response.text();
          },
          catch: (error) =>
            failed(`The site didn't run it. ${error instanceof Error ? error.message : ""}`),
        });
        const answer = yield* Schema.decodeEffect(Schema.fromJsonString(Answer))(text).pipe(
          Effect.mapError(() => failed("The site gave an answer that Pakshi can't read.")),
        );
        if ("failed" in answer) return yield* failed(answer.failed);
        return answer.ok;
      }),
    });
}
