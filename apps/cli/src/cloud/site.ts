import { openCloudSite, Refused } from "@repo/cloud-contract";
import type { KnownError } from "@repo/deploy";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { consoleAddress, loginFile, requestFile } from "./login-file.ts";

export class CloudUnreachable extends Schema.TaggedError<
  CloudUnreachable,
  { readonly brand: unique symbol }
>("@pakshi/cli/CloudUnreachable")("CloudUnreachable", { address: Schema.String }) {
  override get message() {
    return `Pakshi Cloud at ${this.address} can't be reached. Check the connection of this computer.`;
  }
}

export class CloudFailed extends Schema.TaggedError<CloudFailed, { readonly brand: unique symbol }>(
  "@pakshi/cli/CloudFailed",
)("CloudFailed", { status: Schema.Int }) {
  override get message() {
    return `Pakshi Cloud has a problem of its own (HTTP ${this.status}). Nothing on this computer is wrong. Try again in a minute.`;
  }
}

/** The Cloud site refuses a command that it knows to be too old. This is for what it didn't foresee. */
export class AnswerNotUnderstood extends Schema.TaggedError<
  AnswerNotUnderstood,
  { readonly brand: unique symbol }
>("@pakshi/cli/AnswerNotUnderstood")("AnswerNotUnderstood", {}) {
  override get message() {
    return "This version of `@pakshi/cli` doesn't understand Pakshi Cloud's answer. Update it and run the command again.";
  }
}

/** What an answer that isn't in the contract means for the person at this computer. */
function explain(error: HttpClientError | Schema.SchemaError) {
  if (error._tag === "SchemaError") return new AnswerNotUnderstood();
  const { reason, request, response } = error;
  if (reason._tag === "TransportError")
    return new CloudUnreachable({ address: new URL(request.url).origin });
  return response && response.status >= 500
    ? new CloudFailed({ status: response.status })
    : new AnswerNotUnderstood();
}

/** Says in a sentence what an answer means that no call describes. */
export const explained = <A, E extends KnownError, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.catchIf(
      (error): error is Extract<E, HttpClientError | Schema.SchemaError> =>
        error._tag === "HttpClientError" || error._tag === "SchemaError",
      (error) => Effect.fail(explain(error)),
    ),
  );

export const RetryCloudRequest = Context.Reference<boolean>("@pakshi/cli/RetryCloudRequest", {
  defaultValue: () => true,
});

/** Retry temporary failures unless repeating the request would change the result. */
export const talkingToCloud = <A, E extends KnownError, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.updateService(
      HttpClient.HttpClient,
      HttpClient.retryTransient({
        schedule: Schedule.exponential("500 millis").pipe(
          Schedule.while(() => Effect.service(RetryCloudRequest)),
        ),
        times: 5,
      }),
    ),
    explained,
  );

/** The Cloud site, as whoever has logged in on this computer. */
export const openWithLogin = Effect.gen(function* () {
  const { site, token, grant = null } = yield* loginFile.read;
  return { site, login: token, isKey: false, grant, cloud: yield* openCloudSite(site, token) };
});

/** A CI has no login. It gets a key from the site's page. */
export const deployKey = Config.option(Config.Redacted("PAKSHI_DEPLOY_KEY"));

export const separateHome = new Refused({
  reason:
    "Keep project logins separate. Use a workspace with its own home directory and no saved login or PAKSHI_DEPLOY_KEY. To end this login or cancel a pending request, run `npx pakshi logout`.",
});

/** The Cloud site for work on one project, as a CI with a deploy key or as whoever has logged in. */
const openForProject = Effect.fnUntraced(function* (origin: string | undefined) {
  const key = Option.getOrNull(yield* deployKey);
  if (key === null) {
    const opened = yield* openWithLogin;
    yield* consoleAddress(origin, opened);
    return opened;
  }
  const saved = yield* loginFile.optional;
  if (saved?.grant || (yield* requestFile.optional)?.project) return yield* separateHome;
  const site = yield* consoleAddress(origin, { deployKey: true });
  return { site, login: key, isKey: true, grant: null, cloud: yield* openCloudSite(site, key) };
});

/** A project on Pakshi Cloud, and the calls for it. */
export type CloudProject = Effect.Success<ReturnType<typeof openForProject>> & {
  readonly name: string;
  readonly params: { readonly project: string };
};

const projectLoginEnded = {
  _tag: "LoginNeeded",
  message:
    "This project login has ended. Run `npx pakshi logout`, then sign in again with `npx pakshi login --project <project-link>`.",
} as const;

export const onProject = Effect.fnUntraced(function* <A, E extends KnownError, R>(
  { cloud: name, origin }: { readonly cloud: string; readonly origin: string | undefined },
  work: (project: CloudProject) => Effect.Effect<A, E, R>,
) {
  const opened = yield* openForProject(origin);
  const { grant } = opened;
  if (grant && grant.project !== name)
    return yield* new Refused({
      reason: `This login is for ${grant.project} only. Check the project name.`,
    });
  return yield* work({ ...opened, name, params: { project: name } }).pipe(
    Effect.mapError((error) => (grant && error._tag === "LoginNeeded" ? projectLoginEnded : error)),
  );
}, talkingToCloud);
