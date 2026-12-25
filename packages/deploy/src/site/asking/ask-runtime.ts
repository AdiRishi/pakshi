import {
  deployerKeyMinutes,
  type DeployerPurpose,
  newDeployerKey,
  type SiteDefinition,
  versionHeaderName,
} from "@repo/definition";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { AboutRuntime } from "../../backup/rules.ts";
import { askDatabase } from "../../cloudflare/database.ts";
import { DefinitionRefused, RuntimeFailed } from "../errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";

const Status = Schema.Struct({
  version: Schema.String,
  accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
  live: Schema.NullOr(Schema.Int),
});
const Prepared = Schema.Struct({ release: Schema.Int });
const Refused = Schema.fromJsonString(Schema.Struct({ refused: Schema.String }));
/** A webhook that Pakshi made at a payment provider and couldn't delete there. */
export const LeftWebhook = Schema.Struct({
  provider: Schema.String,
  account: Schema.String,
  url: Schema.String,
});
const Disconnected = Schema.Struct({ webhooks: Schema.Array(LeftWebhook) });
const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });
const Candidate = Schema.Struct({
  status: Schema.Int,
  version: Schema.NullOr(Schema.String),
  text: Schema.String,
});

const makeKey = Effect.fnUntraced(function* (database: string, purpose: DeployerPurpose) {
  const { key, statements } = yield* Effect.promise(() => newDeployerKey(purpose));
  yield* askDatabase(
    database,
    statements.map((sql) => ({ sql })),
  );
  return Redacted.make(key);
});

/** A key for the deployment API of a site's Runtime. The command writes it into the site's database. */
export const openKey = (database: string, purpose: DeployerPurpose = "everything") =>
  Effect.cachedWithTTL(makeKey(database, purpose), `${deployerKeyMinutes} minutes`);

/** The headers with which one version of a Runtime takes orders. Any other version says 404. */
export const orderHeaders = (key: Redacted.Redacted, version: string) => ({
  Authorization: `Bearer ${Redacted.value(key)}`,
  [versionHeaderName]: version,
});

export interface RuntimeDoor<E, R> {
  /** Such as "The new version of Pakshi's Runtime". */
  readonly who: string;
  readonly url: string;
  /** From `orderHeaders`, and what leads a request to a version that visitors don't get yet. */
  readonly headers: Effect.Effect<{ readonly [name: string]: string }, E, R>;
}

/** Asks one version of a site's Runtime what only a deployer may ask. */
export function runtimeAsker<E, R>({ who, url, headers }: RuntimeDoor<E, R>) {
  const address = (request: HttpClientRequest.HttpClientRequest) =>
    Effect.map(headers, (current) =>
      request.pipe(HttpClientRequest.prependUrl(url), HttpClientRequest.setHeaders(current)),
    );

  const ask = <A>(
    doing: string,
    request: HttpClientRequest.HttpClientRequest,
    answer: Schema.Codec<A, unknown>,
    // A request can hang while Cloudflare replaces a Worker. What is quick is soon asked again.
    timeout: "10 seconds" | "2 minutes" = "2 minutes",
  ) =>
    keepAsking(
      who,
      Effect.gen(function* () {
        const { status, text } = yield* askWorker(yield* address(request), timeout);
        if (status === 422) {
          const { refused } = yield* Schema.decodeEffect(Refused)(text).pipe(
            Effect.mapError(() => new RuntimeFailed({ doing, detail: "It refused, but not why." })),
          );
          return yield* new DefinitionRefused({ reason: refused });
        }
        // For a while, some of Cloudflare's servers don't know a new Worker and show a page of theirs.
        if (text.startsWith("<")) return yield* new NotYet({ last: `Cloudflare's HTTP ${status}` });
        if (status === 500)
          return yield* new RuntimeFailed({ doing, detail: text.slice(0, 300) || "HTTP 500." });
        if (status !== 200) return yield* new NotYet({ last: `HTTP ${status}` });
        return yield* Schema.decodeEffect(Schema.fromJsonString(answer))(text).pipe(
          Effect.mapError(() => new NotYet({ last: "an answer that isn't the Runtime's" })),
        );
      }),
    );
  return { who, address, ask };
}
export type RuntimeAsker<E, R> = ReturnType<typeof runtimeAsker<E, R>>;

/** What a backup and a restore have to know about a Runtime first. */
export const aboutRuntime = <E, R>({ ask }: RuntimeAsker<E, R>) =>
  ask("say what it keeps", HttpClientRequest.get("/deploy/backup"), AboutRuntime);

/** Longer than one try with a provider that never answers. A broken site has to go all the same. */
const patienceWithProviders = "40 seconds";

/** What a deployment asks a Runtime for. */
export const deploymentCalls = <E, R>({ ask }: RuntimeAsker<E, R>) => {
  const status = ask(
    "say what is live",
    HttpClientRequest.get("/deploy/status"),
    Status,
    "10 seconds",
  );
  const activate = (release: number) =>
    ask(
      "make the release live",
      HttpClientRequest.post("/deploy/activate").pipe(
        HttpClientRequest.bodyJsonUnsafe({ release }),
      ),
      Schema.Unknown,
    ).pipe(Effect.asVoid);
  return {
    status,
    /** Makes the database fit the definition, while the live release goes on. */
    prepare: (definition: SiteDefinition) =>
      ask(
        "prepare the database",
        HttpClientRequest.post("/deploy/prepare").pipe(
          HttpClientRequest.bodyJsonUnsafe(definition),
        ),
        Prepared,
      ).pipe(Effect.map(({ release }) => release)),
    activate,
    /** Tells payment providers what changed, such as the address, without a deployment. */
    activateAgain: Effect.flatMap(status, ({ live }) =>
      live === null ? Effect.void : activate(live),
    ),
    /**
     * Deletes the webhooks that Pakshi made at payment providers, because only the Runtime has the
     * keys. Answers with those that stay.
     */
    disconnect: ask(
      "delete the webhooks at the payment providers",
      HttpClientRequest.post("/deploy/disconnect"),
      Disconnected,
    ).pipe(
      Effect.map(({ webhooks }) => webhooks),
      Effect.timeout(patienceWithProviders),
    ),
    /** Lets somebody become the first owner, or gives an owner a new password. */
    linkForOwner: (email: string) =>
      ask(
        "make a link for the owner",
        HttpClientRequest.post("/deploy/owner").pipe(HttpClientRequest.bodyJsonUnsafe({ email })),
        Link,
      ),
    /** Lets somebody sign in on the site without a code. */
    linkForAccount: (email: string) =>
      ask(
        "make a link for signing in",
        HttpClientRequest.post("/deploy/sign-in").pipe(HttpClientRequest.bodyJsonUnsafe({ email })),
        Link,
      ),
    /** On Pakshi Cloud, opens a page of the site that visitors don't get yet. */
    openCandidate: (path: string) =>
      ask(
        "open the new version of the site",
        HttpClientRequest.get("/deploy/candidate").pipe(
          HttpClientRequest.setUrlParam("path", path),
        ),
        Candidate,
        "10 seconds",
      ),
  };
};
