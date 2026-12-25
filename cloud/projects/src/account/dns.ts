import { CloudflareError, patient } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

const Answer = Schema.fromJsonString(
  Schema.Struct({
    Answer: Schema.optionalKey(
      Schema.Array(Schema.Struct({ type: Schema.Int, data: Schema.String })),
    ),
  }),
);
const txt = 16;

/** The TXT records of a name. A Worker has no DNS of its own, so it asks Cloudflare's resolver. */
export const findTexts = Effect.fn("findTexts")(function* (name: string) {
  const failed = (status: number) =>
    new CloudflareError({
      doing: `look up the TXT records of ${name}`,
      status,
      codes: [],
      detail: `Its resolver gave HTTP ${status}.`,
    });
  const client = patient(yield* HttpClient.HttpClient);
  const request = HttpClientRequest.get("https://cloudflare-dns.com/dns-query").pipe(
    HttpClientRequest.setUrlParams({ name, type: "TXT" }),
    HttpClientRequest.setHeader("Accept", "application/dns-json"),
  );
  const { status, text } = yield* client.execute(request).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({ status: response.status, text })),
    ),
    Effect.mapError(() => failed(0)),
  );
  if (status !== 200) return yield* failed(status);
  const { Answer: records = [] } = yield* Schema.decodeEffect(Answer)(text).pipe(
    Effect.mapError(() => failed(502)),
  );
  // It comes with the quotes of a zone file.
  return records.flatMap(({ type, data }) => (type === txt ? [data.replaceAll('"', "")] : []));
});
