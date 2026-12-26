import type { R2Bucket } from "@cloudflare/workers-types";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { writeLine } from "../log/line.ts";
import { requestIdOf } from "../log/request-id.ts";

/*
 * The site's object decides who gets a file, and the Worker in front of it sends the bytes. So a
 * film doesn't pass through the object, which then has nothing to do while somebody watches it.
 */

/** Only an answer of the object has it. The Worker takes it away before anybody else sees it. */
const header = "Pakshi-Stored-Body";

const StoredBody = Schema.fromJsonString(
  Schema.Struct({
    key: Schema.String,
    /** A part of the file, in bytes. */
    range: Schema.optionalKey(Schema.Struct({ offset: Schema.Int, length: Schema.Int })),
  }),
);
type StoredBody = typeof StoredBody.Type;

/** Only the files that people uploaded. Nothing else in the bucket is ever sent this way. */
const servedFolder = "files/";

/** The header with which an answer says that its body is a file of the bucket. */
export const storedBody = (body: StoredBody) => ({
  [header]: Schema.encodeSync(StoredBody)(body),
});

/** Gives the object's answer to a request the body that it names. Any other answer stays as it is. */
export async function withStoredBody(
  bucket: Pick<R2Bucket, "get">,
  request: Request,
  answer: Response,
) {
  const named = answer.headers.get(header);
  if (named === null) return answer;
  const headers = new Headers(answer.headers);
  headers.delete(header);
  const { key, range } = Option.getOrThrow(Schema.decodeOption(StoredBody)(named));
  const found = key.startsWith(servedFolder) ? await bucket.get(key, range && { range }) : null;
  if (found) return new Response(found.body, { status: answer.status, headers });
  writeLine("error", {
    what: "The bucket doesn't have a file",
    request: requestIdOf(request),
  });
  return new Response("This file is missing.", { status: 500 });
}
