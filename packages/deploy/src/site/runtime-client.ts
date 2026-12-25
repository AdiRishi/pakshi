import {
  deployerKeyMinutes,
  newDeployerKey,
  type SiteDefinition,
  versionHeaderName,
} from "@repo/definition";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { runStatements } from "../cloudflare/storage.ts";
import { type Version, versionHeader } from "../cloudflare/workers.ts";
import { DefinitionRefused, RuntimeFailed } from "./errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";
import type { FoundWorker } from "./look.ts";

const Status = Schema.Struct({ version: Schema.String, live: Schema.NullOr(Schema.Int) });
const Prepared = Schema.Struct({ release: Schema.Int });
const Activated = Schema.Unknown;
const Refused = Schema.fromJsonString(Schema.Struct({ refused: Schema.String }));

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

/** Lets whoever has it give orders to the Runtime for some minutes. */
export const writeKey = Effect.fnUntraced(function* (database: string) {
  const { key, statements } = yield* Effect.promise(newDeployerKey);
  yield* runStatements(database, statements);
  return Redacted.make(key);
});

/**
 * Opens the deployment API of a site's Runtime, with a key that this command writes into the site's
 * database.
 */
export const openRuntime = Effect.fnUntraced(function* (
  worker: Pick<FoundWorker, "name" | "url">,
  database: string,
) {
  const key = yield* Effect.cachedWithTTL(writeKey(database), `${deployerKeyMinutes} minutes`);
  return (version: Version, { live }: { readonly live: boolean } = { live: true }) =>
    runtimeClient(worker, version, live, key);
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;

/** Every request names the version that must answer, and any other one says 404. */
function runtimeClient<E, R>(
  { name, url }: Pick<FoundWorker, "name" | "url">,
  version: Version,
  /** `false` for a version that has no visitors yet. */
  live: boolean,
  key: Effect.Effect<Redacted.Redacted, E, R>,
) {
  const ask = <A>(
    doing: string,
    request: HttpClientRequest.HttpClientRequest,
    answer: Schema.Codec<A, unknown>,
  ) =>
    keepAsking(
      live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      Effect.gen(function* () {
        const { status, text } = yield* askWorker(
          request.pipe(
            HttpClientRequest.prependUrl(url),
            HttpClientRequest.bearerToken(yield* key),
            HttpClientRequest.setHeader(versionHeaderName, version.id),
            HttpClientRequest.setHeaders(live ? {} : versionHeader(name, version.id)),
          ),
          "2 minutes",
        );
        if (status === 422) {
          const { refused } = yield* Schema.decodeEffect(Refused)(text).pipe(
            Effect.mapError(() => new RuntimeFailed({ doing, detail: "It refused, but not why." })),
          );
          return yield* new DefinitionRefused({ reason: refused });
        }
        // Its own failures are 500. Cloudflare and the placeholder have other numbers.
        if (status === 500)
          return yield* new RuntimeFailed({ doing, detail: text.slice(0, 300) || "HTTP 500." });
        if (status !== 200) return yield* new NotYet({ last: `HTTP ${status}` });
        return yield* Schema.decodeEffect(Schema.fromJsonString(answer))(text).pipe(
          Effect.mapError(() => new NotYet({ last: "an answer that isn't the Runtime's" })),
        );
      }),
    );

  return {
    status: ask("say what is live", HttpClientRequest.get("/deploy/status"), Status),
    /** Makes the database fit the definition, while the live release goes on. */
    prepare: (definition: SiteDefinition) =>
      ask(
        "prepare the database",
        HttpClientRequest.post("/deploy/prepare").pipe(
          HttpClientRequest.bodyJsonUnsafe(definition),
        ),
        Prepared,
      ).pipe(Effect.map(({ release }) => release)),
    activate: (release: number) =>
      ask(
        "make the release live",
        HttpClientRequest.post("/deploy/activate").pipe(
          HttpClientRequest.bodyJsonUnsafe({ release }),
        ),
        Activated,
      ).pipe(Effect.asVoid),
    /** Lets somebody become the first owner, or gives an owner a new password. */
    linkForOwner: (email: string) =>
      ask(
        "make a link for the owner",
        HttpClientRequest.post("/deploy/owner").pipe(HttpClientRequest.bodyJsonUnsafe({ email })),
        Link,
      ),
  };
}
