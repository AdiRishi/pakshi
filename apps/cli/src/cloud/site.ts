import { type CloudSite, openCloudSite } from "@repo/cloud-contract";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { cloudAddress, loginFile } from "./login-file.ts";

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
export const explained = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  work: Effect.Effect<A, E, R>,
) =>
  work.pipe(
    Effect.catchIf(
      (error): error is Extract<E, HttpClientError | Schema.SchemaError> =>
        error._tag === "HttpClientError" || error._tag === "SchemaError",
      (error) => Effect.fail(explain(error)),
    ),
  );

/**
 * For all work with the Cloud site. Each of its calls can be repeated, so it asks again if no answer
 * came or the server failed. Every other answer counts.
 */
export const talkingToCloud = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  work: Effect.Effect<A, E, R>,
) =>
  work.pipe(
    Effect.updateService(
      HttpClient.HttpClient,
      HttpClient.retryTransient({ schedule: Schedule.exponential("500 millis"), times: 5 }),
    ),
    explained,
  );

/** The Cloud site, as whoever has logged in on this computer. */
export const openWithLogin = Effect.gen(function* () {
  const { site, token } = yield* loginFile.read;
  return { site, login: token, isKey: false, cloud: yield* openCloudSite(site, token) };
});

/** A CI has no login. It gets a key from the site's page. */
export const deployKey = Config.option(Config.Redacted("PAKSHI_DEPLOY_KEY"));

/** The Cloud site for work on one project, as a CI with a deploy key or as whoever has logged in. */
const openForProject = Effect.gen(function* () {
  const key = Option.getOrNull(yield* deployKey);
  if (key === null) return yield* openWithLogin;
  const site = yield* cloudAddress;
  return { site, login: key, isKey: true, cloud: yield* openCloudSite(site, key) };
});

/** A project on Pakshi Cloud, and the calls for it. */
export interface CloudProject {
  readonly name: string;
  readonly cloud: CloudSite;
  /** The address of the Cloud site, and what opens it: a login or a deploy key. */
  readonly site: string;
  readonly login: Redacted.Redacted;
  /** A CI with a deploy key, and not a person. */
  readonly isKey: boolean;
  /** Names the project in each call. */
  readonly params: { readonly project: string };
}

/** Does something with the project of this name, as whoever this computer or CI is. */
export const onProject = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  name: string,
  work: (project: CloudProject) => Effect.Effect<A, E, R>,
) =>
  openForProject.pipe(
    Effect.flatMap((opened) => work({ ...opened, name, params: { project: name } })),
    talkingToCloud,
  );
