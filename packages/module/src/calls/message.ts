import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";
import { decodeInput } from "./dispatch.ts";

const unreadable = () => new Refusal({ code: "invalid", message: "This request can't be read." });

/**
 * Reads the message of a request, and its uploads. With uploads the message is the part `call` of a
 * form, and the files are parts named by number.
 */
export const messageReader = <Message>(schema: Schema.Codec<Message, Json>) => {
  const decode = decodeInput(schema);
  const decodePart = decodeInput(Schema.fromJsonString(schema));
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
    if (!web.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const message = yield* request.json.pipe(Effect.mapError(unreadable));
      return { message: yield* decode(message), files: [] };
    }
    const form = yield* Effect.tryPromise({ try: () => web.formData(), catch: unreadable });
    const files: File[] = [];
    for (let part = form.get("0"); part instanceof File; part = form.get(String(files.length)))
      files.push(part);
    return { message: yield* decodePart(form.get("call")), files };
  });
};
