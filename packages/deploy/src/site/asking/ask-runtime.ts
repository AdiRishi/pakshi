import { type SiteDefinition } from "@repo/definition";
import {
  DeploymentApi,
  type FirstOwner,
  OrderRefused,
  type StudioOwnership,
  type Succession,
} from "@repo/definition/deployment-api";
import {
  commandVersion,
  commandVersionHeader,
  deployerKeyMinutes,
  deployersFolder,
  isOldDeployerFile,
  newDeployerKey,
  versionHeaderName,
} from "@repo/definition/hosting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import type * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";

import { deleteFile, leaveFile, listFileKeys } from "../../cloudflare/storage.ts";
import { DefinitionRefused, RuntimeFailed, NoAnswer } from "../errors.ts";
import { keepAsking, NotYet } from "./keep-asking.ts";

const makeKey = Effect.fnUntraced(function* (bucket: string) {
  const now = yield* Clock.currentTimeMillis;
  const { key, file } = yield* Effect.promise(() => newDeployerKey(now));
  yield* leaveFile(bucket, file);
  const old = (yield* listFileKeys(bucket, deployersFolder)).filter((name) =>
    isOldDeployerFile(name, now),
  );
  yield* Effect.forEach(old, (name) => deleteFile(bucket, name), { discard: true });
  return Redacted.make(key);
});

/**
 * A key for the deployment API of a site's Runtime. The command leaves a file for it in the site's
 * bucket, which proves that it may write there.
 */
export const openKey = (bucket: string) =>
  Effect.cachedWithTTL(makeKey(bucket), `${deployerKeyMinutes} minutes`);

/**
 * The headers with which a Runtime takes orders. `version` names the one of the object's versions
 * that has to answer, also if visitors don't get it yet. Without it, the live one answers.
 */
export const orderHeaders = (key: Redacted.Redacted, version?: string) => ({
  Authorization: `Bearer ${Redacted.value(key)}`,
  ...(version !== undefined && { [versionHeaderName]: version }),
});

export interface RuntimeDoor<E, R> {
  /** Such as "The new version of Pakshi's Runtime". */
  readonly who: string;
  readonly url: string;
  /** From `orderHeaders`, and what leads a request to a version that visitors don't get yet. */
  readonly headers: Effect.Effect<{ readonly [name: string]: string }, E, R>;
}

/** The deployment API of a Runtime, for whoever has these headers. */
export const openDeploymentApi = (
  url: string,
  headers: { readonly [name: string]: string },
  /** Of a file, which goes out while it is read. */
  body?: HttpBody.HttpBody,
) =>
  HttpApiClient.make(DeploymentApi, {
    baseUrl: url,
    transformClient: HttpClient.mapRequest((request) => {
      const allowed = HttpClientRequest.setHeaders(request, {
        ...headers,
        [commandVersionHeader]: String(commandVersion),
      });
      return body ? HttpClientRequest.setBody(allowed, body) : allowed;
    }),
  });
type Runtime = Effect.Success<ReturnType<typeof openDeploymentApi>>;

/** Says what it means when a call doesn't work. */
const explain = Effect.fnUntraced(function* (
  doing: string,
  error: OrderRefused | HttpClientError | Schema.SchemaError,
) {
  if (error instanceof OrderRefused) return yield* new DefinitionRefused({ reason: error.refused });
  const strange = new NotYet({ last: "an answer that isn't the Runtime's" });
  if (error._tag === "SchemaError") return yield* strange;
  if (!error.response) return yield* new NotYet({ last: "no answer" });
  const { status } = error.response;
  if (status === 422)
    return yield* new RuntimeFailed({ doing, detail: "It refused, but not why." });
  const text = yield* Effect.mapError(error.response.text, () => new NotYet({ last: "no answer" }));
  // For a while, some of Cloudflare's servers don't know a new Worker and show a page of theirs.
  if (text.startsWith("<")) return yield* new NotYet({ last: `Cloudflare's HTTP ${status}` });
  if (status === 500)
    return yield* new RuntimeFailed({ doing, detail: text.slice(0, 300) || "HTTP 500." });
  return yield* status === 200 ? strange : new NotYet({ last: `HTTP ${status}` });
});

interface Asking {
  /** A request can hang while Cloudflare replaces a Worker. What is quick is soon asked again. */
  readonly timeout?: "10 seconds" | "2 minutes";
  readonly body?: HttpBody.HttpBody;
}

/** Asks one version of a site's Runtime what only a deployer may ask. */
export function runtimeAsker<E, R>({ who, url, headers }: RuntimeDoor<E, R>) {
  /** An older Runtime says 404 to a call that it doesn't know, as another version of it does. */
  const once = <A>(
    doing: string,
    call: (
      runtime: Runtime,
    ) => Effect.Effect<A, OrderRefused | HttpClientError | Schema.SchemaError>,
    { timeout = "2 minutes", body }: Asking = {},
  ) =>
    Effect.gen(function* () {
      const runtime = yield* openDeploymentApi(url, yield* headers, body);
      return yield* call(runtime).pipe(
        Effect.catch((error) => explain(doing, error)),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(new NotYet({ last: "no answer" })),
        }),
      );
    });
  /** Asks until the answer comes from the Runtime. */
  const ask = <A>(...asked: Parameters<typeof once<A>>) => keepAsking(who, once(...asked));
  return { ask, once, who };
}
export type RuntimeAsker<E, R> = ReturnType<typeof runtimeAsker<E, R>>;

/** What a backup and a restore have to know about a Runtime first. */
export const aboutRuntime = <E, R>({ ask }: RuntimeAsker<E, R>) =>
  ask("say what it keeps", ({ backup }) => backup.about());

/** Longer than one try with a provider that never answers. A broken site has to go all the same. */
const patienceWithProviders = "40 seconds";

/** A broken live Runtime must still be replaceable. */
export const patienceWithLive = "20 seconds";

/** What a deployment asks a Runtime for. */
export const deploymentCalls = <E, R>({ ask, once, who }: RuntimeAsker<E, R>) => {
  const status = ask("say what is live", ({ deployment }) => deployment.status(), {
    timeout: "10 seconds",
  });
  /**
   * Waits until the site's object runs an upload of the Runtime Worker, with its settings, and until
   * the Worker in front of the object answers with it too. Some of Cloudflare's servers go on with
   * the Worker from before for some seconds, so one good answer proves nothing: on a real account
   * on 26 Dec 2026, a Worker that threw for every request passed with one. It takes five in a row,
   * a second apart.
   */
  const runs = ({ id }: { readonly id: string }) => {
    const sees = once("say what is live", ({ deployment }) => deployment.status(), {
      timeout: "10 seconds",
    }).pipe(
      Effect.flatMap(({ worker }) =>
        worker === id ? Effect.void : Effect.fail(new NotYet({ last: "the version before" })),
      ),
    );
    return keepAsking(
      who,
      Effect.repeat(sees, { times: 4, schedule: Schedule.spaced("1 second") }),
    ).pipe(Effect.asVoid);
  };
  const activateOnce = (release: number) =>
    once("make the release live", ({ deployment }) =>
      Effect.asVoid(deployment.activate({ payload: { release } })),
    );
  return {
    status,
    liveStatus: status.pipe(
      Effect.timeout(patienceWithLive),
      Effect.orElseSucceed(() => null),
    ),
    runs,
    /**
     * What Pakshi has given up, or `null` if this Runtime can't say. Whoever wants to know what is live
     * gets that all the same, so it asks once.
     */
    problems: once(
      "say what went wrong",
      ({ deployment }) => Effect.map(deployment.problems(), ({ problems }) => problems),
      { timeout: "10 seconds" },
    ).pipe(Effect.orElseSucceed(() => null)),
    /** Makes the database fit the definition, while the live release goes on. */
    prepare: (definition: SiteDefinition) =>
      ask("prepare the database", ({ deployment }) =>
        Effect.map(deployment.prepare({ payload: definition }), ({ release }) => release),
      ),
    /**
     * Which saved values the definition doesn't use, or `null` if this Runtime can't say. One that is
     * broken must not stand in the way of the deployment that repairs it.
     */
    leftBehind: (definition: SiteDefinition) =>
      ask(
        "look for saved values that the release leaves behind",
        ({ deployment }) => deployment.leftBehind({ payload: definition }),
        { timeout: "10 seconds" },
      ).pipe(
        Effect.timeout("20 seconds"),
        Effect.orElseSucceed(() => null),
      ),
    // A retry must check which site is still serving visitors.
    activate: (release: number) =>
      activateOnce(release).pipe(
        Effect.mapError((error) =>
          error instanceof NotYet ? new NoAnswer({ who, last: error.last }) : error,
        ),
      ),
    /** Leaves the site's jobs and schedules alone until a release goes live again. */
    rest: ask("let the site rest", ({ deployment }) => deployment.rest()),
    /** Gives the site another key, which signs everybody out. */
    renewKey: ({ duringRewind }: { readonly duringRewind: boolean }) =>
      ask("give the site another key", ({ deployment }) =>
        deployment.renewKey({ payload: { duringRewind } }),
      ),
    /** Gives visitors another version of the Runtime that the site's object has. */
    switchRuntime: (to: string) =>
      ask("switch to another version of the Runtime", ({ deployment }) =>
        Effect.asVoid(deployment.switchRuntime({ payload: { to } })),
      ),
    /** Tells payment providers what changed, such as the address, without a deployment. */
    activateAgain: Effect.flatMap(status, ({ live }) =>
      live === null ? Effect.void : keepAsking(who, activateOnce(live)),
    ),
    /**
     * Deletes the webhooks that Pakshi made at payment providers, because only the Runtime has the
     * keys. Answers with those that stay.
     */
    disconnect: ask("delete the webhooks at the payment providers", ({ deployment }) =>
      Effect.map(deployment.disconnect(), ({ webhooks }) => webhooks),
    ).pipe(Effect.timeout(patienceWithProviders)),
    previewStudio: (email: string) =>
      ask("open Studio on a preview", ({ deployment }) =>
        deployment.previewStudio({ payload: { email } }),
      ),
    succession: (studio: string, request: typeof Succession.Type) =>
      ask("review Studio succession", ({ deployment }) =>
        deployment.succession({ payload: { studio, request } }),
      ),
    inviteFirstOwner: (payload: typeof FirstOwner.Type) =>
      ask("invite the first Studio owner", ({ deployment }) =>
        deployment.inviteFirstOwner({ payload }),
      ),
    advanceOwnership: (payload: typeof StudioOwnership.Type) =>
      ask("end earlier Studio nominations", ({ deployment }) =>
        deployment.advanceOwnership({ payload }),
      ),
    /** Takes these people off the staff, and says whether the site still has an owner. */
    removeStaff: (emails: readonly string[]) =>
      ask(
        "take somebody off the staff",
        ({ deployment }) => deployment.removeStaff({ payload: { emails } }),
        { timeout: "10 seconds" },
      ).pipe(
        // Many sites are asked one after another, and one that is broken must not hold up the others.
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.fail(new NoAnswer({ who, last: "no answer" })),
        }),
      ),
    /** Lets somebody sign in on the site without a code. */
    linkForAccount: (email: string) =>
      ask("make a link for signing in", ({ deployment }) =>
        deployment.linkForAccount({ payload: { email } }),
      ),
    /** How many people have a passkey, or `null` if this Runtime can't say. */
    countPasskeys: ask(
      "count the people with a passkey",
      ({ deployment }) => deployment.countPasskeys(),
      { timeout: "10 seconds" },
    ).pipe(
      Effect.timeout("20 seconds"),
      Effect.map(({ people }) => people),
      Effect.orElseSucceed(() => null),
    ),
    /** On Pakshi Cloud, opens a page of the site that visitors don't get yet. */
    openCandidate: (path: string) =>
      ask(
        "open the new version of the site",
        ({ deployment }) => deployment.openCandidate({ query: { path } }),
        { timeout: "10 seconds" },
      ),
  };
};
