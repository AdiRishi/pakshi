import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { sendPart } from "./send.ts";

export const uploadPath = "/staff/uploads/:id/:number";

/** Takes the part of the upload that the address of the request names, for whoever is in `Call`. */
export const receivePart = Effect.gen(function* () {
  const { id = "", number = "" } = yield* HttpRouter.params;
  const { body } = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest).pipe(
    Effect.orDie,
  );
  return yield* sendPart(id, Number(number), body);
}).pipe(Effect.catchTag("SqlError", Effect.die));
