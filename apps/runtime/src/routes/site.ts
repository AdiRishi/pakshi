import type { CallAnswer } from "@repo/definition";
import { decodeInput, dispatcherOf } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { modules } from "../modules.ts";
import { watchGuest } from "../visitor.ts";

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
const decodeMessage = decodeInput(Message);
const decodePart = decodeInput(Schema.fromJsonString(Message));

const { answer } = dispatcherOf(modules.flatMap(({ calls }) => calls ?? []));

/** With uploads the message is one part of a form, and the files are parts named by number. */
const readMessage = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const web = yield* HttpServerRequest.toWeb(request);
  if (!web.headers.get("content-type")?.startsWith("multipart/form-data"))
    return { ...(yield* decodeMessage(yield* request.json)), files: [] };
  const form = yield* Effect.promise(() => web.formData());
  const files: File[] = [];
  for (let part = form.get("0"); part instanceof File; part = form.get(String(files.length)))
    files.push(part);
  return { ...(yield* decodePart(form.get("call"))), files };
});

/** Everything that the site's server code asks for. Only the site's own binding reaches it. */
export const siteRoutes = HttpRouter.add(
  "POST",
  "/call",
  Effect.gen(function* () {
    const { call, input, visitor, ...caller } = yield* readMessage;
    const { seen, wasRemembered } = watchGuest(visitor);
    const body = yield* calling({ ...caller, visitor: seen }, answer(call, input));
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
