import type { CallAnswer } from "@repo/definition";
import { dispatcherOf, messageReader } from "@repo/runtime/host";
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
      address: Schema.NullOr(Schema.String),
    }),
  ),
  extension: Schema.NullOr(Schema.String),
  run: Schema.NullOr(Schema.String),
});
const readMessage = messageReader(Message);

const { answer } = dispatcherOf(modules.flatMap(({ calls }) => calls ?? []));

/** Everything that the site's server code asks for. Only the site's own binding reaches it. */
export const siteRoutes = HttpRouter.add(
  "POST",
  "/call",
  Effect.gen(function* () {
    const { message, files } = yield* readMessage;
    const { call, input, visitor, ...caller } = message;
    const { seen, wasRemembered } = watchGuest(visitor);
    const body = yield* calling({ ...caller, files, visitor: seen }, answer(call, input));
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
