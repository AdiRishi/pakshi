import { currentPreview } from "@repo/data";
import type { CallAnswer } from "@repo/definition";
import { Refusal } from "@repo/runtime";
import { dispatcherOf, isReading, messageReader } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { modules } from "../modules.ts";
import { watchGuest } from "../visitor.ts";

/** After a rollback an older site asks a newer Runtime, so a key that comes later must be optional. */
const Message = Schema.Struct({
  call: Schema.String,
  input: Schema.Json,
  visitor: Schema.NullOr(
    Schema.Struct({
      session: Schema.NullOr(Schema.String),
      guest: Schema.NullOr(Schema.String),
      preview: Schema.NullOr(Schema.String),
      address: Schema.NullOr(Schema.String),
    }),
  ),
  extension: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
});
const readMessage = messageReader(Message);

const groups = modules.flatMap(({ calls }) => calls ?? []);
const { answer } = dispatcherOf(groups);
const reads = new Set(
  groups.flatMap(({ requests }) =>
    [...requests].flatMap(([name, call]) => (isReading(call) ? [name] : [])),
  ),
);

/** A member of staff who only looks at a draft must not book, pay or send anything by accident. */
const refuseInPreview = Effect.fnUntraced(function* (call: string) {
  if (reads.has(call) || !(yield* currentPreview)) return;
  return yield* new Refusal({
    code: "invalid",
    message: "This is a preview, so nothing is saved, sent or paid. Close the preview first.",
  });
});

/** Everything that the site's server code asks for. Only the site's own binding reaches it. */
export const siteRoutes = HttpRouter.add(
  "POST",
  "/call",
  Effect.gen(function* () {
    const { message, files } = yield* readMessage;
    const { call, input, visitor, ...caller } = message;
    const { seen, wasRemembered } = watchGuest(visitor);
    const body = yield* calling(
      { ...caller, files, visitor: seen },
      Effect.andThen(refuseInPreview(call), answer(call, input)).pipe(
        Effect.catchTag("Refusal", (refusal) =>
          Effect.succeed({ refused: Schema.encodeSync(Refusal)(refusal) }),
        ),
      ),
    );
    return HttpServerResponse.jsonUnsafe(
      body,
      wasRemembered() ? { headers: { "Pakshi-Remember-Guest": "1" } } : {},
    );
  }).pipe(
    Effect.catchTag("Refusal", ({ message }) =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message } satisfies CallAnswer)),
    ),
  ),
);
