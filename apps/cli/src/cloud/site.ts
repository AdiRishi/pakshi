import { type CloudSite, openCloudSite } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { loginFile } from "./login-file.ts";

export class CloudUnreachable extends Schema.TaggedError<
  CloudUnreachable,
  { readonly brand: unique symbol }
>("@pakshi/cli/CloudUnreachable")("CloudUnreachable", { detail: Schema.String }) {
  override get message() {
    return `Pakshi Cloud didn't answer as it should: ${this.detail}. Nothing on this computer is wrong. Try again in a minute, and update @pakshi/cli if it stays like this.`;
  }
}

/**
 * For all work with the Cloud site. Each of its calls can be repeated, so a lost answer or a restart
 * of the server isn't the end. A failure that is no refusal is nothing that the person can mend.
 */
export const talkingToCloud = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  work: Effect.Effect<A, E, R>,
) =>
  work.pipe(
    Effect.updateService(
      HttpClient.HttpClient,
      HttpClient.retryTransient({ schedule: Schedule.exponential("500 millis"), times: 5 }),
    ),
    Effect.catchIf(
      (error): error is Extract<E, { readonly _tag: "HttpClientError" | "SchemaError" }> =>
        error._tag === "HttpClientError" || error._tag === "SchemaError",
      ({ message }) => Effect.fail(new CloudUnreachable({ detail: message })),
    ),
  );

/** The Cloud site, as whoever has logged in on this computer. */
export const openWithLogin = Effect.gen(function* () {
  const { site, token } = yield* loginFile.read;
  return { site, cloud: yield* openCloudSite(site, token) };
});

/** A project on Pakshi Cloud, and the calls for it. */
export interface CloudProject {
  readonly name: string;
  readonly cloud: CloudSite;
  /** Names the project in each call. */
  readonly params: { readonly project: string };
}
