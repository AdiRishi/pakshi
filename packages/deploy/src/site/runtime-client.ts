import { openAsBlob } from "node:fs";

import {
  deployerKeyMinutes,
  newDeployerKey,
  type SiteDefinition,
  versionHeaderName,
} from "@repo/definition";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { AboutRuntime } from "../backup/rules.ts";
import { askDatabase } from "../cloudflare/database.ts";
import { type Version, versionHeader } from "../cloudflare/workers.ts";
import { DefinitionRefused, RuntimeFailed } from "./errors.ts";
import { askWorker, keepAsking, NotYet } from "./keep-asking.ts";
import type { FoundWorker } from "./look.ts";

const Status = Schema.Struct({ version: Schema.String, live: Schema.NullOr(Schema.Int) });
const Prepared = Schema.Struct({ release: Schema.Int });
const Activated = Schema.Unknown;
const Refused = Schema.fromJsonString(Schema.Struct({ refused: Schema.String }));

/** A webhook that Pakshi made at a payment provider and couldn't delete there. */
const LeftWebhook = Schema.Struct({
  provider: Schema.String,
  account: Schema.String,
  url: Schema.String,
});
const Disconnected = Schema.Struct({ webhooks: Schema.Array(LeftWebhook) });

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

/** Lets whoever has it give orders to the Runtime for some minutes. */
export const writeKey = Effect.fnUntraced(function* (database: string) {
  const { key, statements } = yield* Effect.promise(newDeployerKey);
  yield* askDatabase(
    database,
    statements.map((sql) => ({ sql })),
  );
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

const fileRequest = (method: "GET" | "PUT", key: string) =>
  HttpClientRequest.make(method)(`/deploy/file?key=${encodeURIComponent(key)}`);

/** Writes an answer into a file, which only gets its name once it is whole. */
const download = Effect.fnUntraced(
  function* (request: HttpClientRequest.HttpClientRequest, path: string) {
    const fs = yield* FileSystem.FileSystem;
    const client = yield* HttpClient.HttpClient;
    const unfinished = `${path}.part`;
    const response = yield* client.execute(request);
    if (response.status === 410) return false;
    if (response.status !== 200) return yield* new NotYet({ last: `HTTP ${response.status}` });
    yield* Stream.run(response.stream, fs.sink(unfinished, { mode: 0o600 }));
    yield* fs.rename(unfinished, path);
    return true;
  },
  // A connection that breaks is tried again from the start of the file.
  Effect.catchTag("HttpClientError", () =>
    Effect.fail(new NotYet({ last: "a connection that broke" })),
  ),
);

/** Every request names the version that must answer, and any other one says 404. */
function runtimeClient<E, R>(
  { name, url }: Pick<FoundWorker, "name" | "url">,
  version: Version,
  /** `false` for a version that has no visitors yet. */
  live: boolean,
  key: Effect.Effect<Redacted.Redacted, E, R>,
) {
  const who = live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime";
  const address = (request: HttpClientRequest.HttpClientRequest) =>
    Effect.map(key, (key) =>
      request.pipe(
        HttpClientRequest.prependUrl(url),
        HttpClientRequest.bearerToken(key),
        HttpClientRequest.setHeader(versionHeaderName, version.id),
        HttpClientRequest.setHeaders(live ? {} : versionHeader(name, version.id)),
      ),
    );

  const ask = <A>(
    doing: string,
    request: HttpClientRequest.HttpClientRequest,
    answer: Schema.Codec<A, unknown>,
  ) =>
    keepAsking(
      who,
      Effect.gen(function* () {
        const { status, text } = yield* askWorker(yield* address(request), "2 minutes");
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

  const status = ask("say what is live", HttpClientRequest.get("/deploy/status"), Status);
  const activate = (release: number) =>
    ask(
      "make the release live",
      HttpClientRequest.post("/deploy/activate").pipe(
        HttpClientRequest.bodyJsonUnsafe({ release }),
      ),
      Activated,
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
    /** Deletes the webhooks that Pakshi made at payment providers. Answers with those that stay. */
    disconnect: ask(
      "delete the webhooks at the payment providers",
      HttpClientRequest.post("/deploy/disconnect"),
      Disconnected,
    ).pipe(Effect.map(({ webhooks }) => webhooks)),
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
    /** What a backup and a restore have to know about this version. */
    about: ask("say what it keeps", HttpClientRequest.get("/deploy/backup"), AboutRuntime),
    /** The keys of these files that the bucket has. */
    knownFiles: (keys: readonly string[]) =>
      ask(
        "look for the files",
        HttpClientRequest.post("/deploy/files/known").pipe(HttpClientRequest.bodyJsonUnsafe(keys)),
        Schema.Array(Schema.String),
      ),
    /** Saves a file on this computer. `false` if the bucket doesn't have it. */
    readFile: (file: string, path: string) =>
      keepAsking(
        who,
        Effect.flatMap(address(fileRequest("GET", file)), (r) => download(r, path)),
      ),
    writeFile: (file: string, path: string) =>
      Effect.gen(function* () {
        // Node reads it while it sends it.
        const content = yield* Effect.promise(() => openAsBlob(path));
        const request = fileRequest("PUT", file).pipe(
          HttpClientRequest.setBody(HttpBody.raw(content)),
        );
        yield* ask("save a file", request, Schema.Unknown);
      }),
  };
}
