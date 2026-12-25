import type { SiteDefinition } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import { type Version, versionHeader } from "../cloudflare/workers.ts";
import { DefinitionRefused, RuntimeFailed } from "./errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";
import type { FoundWorker } from "./look.ts";

const Status = Schema.Struct({ version: Schema.String, live: Schema.NullOr(Schema.Int) });
const Prepared = Schema.Struct({ release: Schema.Int });
const Activated = Schema.Unknown;
const Refused = Schema.fromJsonString(Schema.Struct({ refused: Schema.String }));

/** The text binding with the token that one version of the Runtime asks for. */
export const tokenBinding = "DEPLOY_TOKEN";

/**
 * The deployment API of one version of the Runtime. Every version has a token of its own, so another
 * one answers 404 while Cloudflare is still switching, and never does the work of this one.
 */
export function runtimeClient(
  { name, url }: Pick<FoundWorker, "name" | "url">,
  version: Version,
  /** `false` for a version that has no visitors yet. */
  live: boolean,
) {
  const token = version.bindings?.find((binding) => binding.name === tokenBinding)?.text ?? "";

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
            HttpClientRequest.bearerToken(token),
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
  };
}
