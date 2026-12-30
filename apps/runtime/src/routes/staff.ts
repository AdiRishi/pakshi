import { staffCallPath, staffSignInPath, staffUploadPath } from "@repo/definition/hosting";
import { receivePart } from "@repo/files/runtime";
import type { Refusal } from "@repo/module/runtime";
import { answerSignedIn, answerSignIn, answerStaff } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Bindings, Versions } from "../bindings.ts";
import { calling } from "../calling.ts";
import { forInstalled } from "../modules.ts";

/** Before the first deployment has finished. */
const noRelease = ({ message }: Refusal) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message }, { status: 503 }));

/** Whoever asks is nobody with rights until the staff module has found out who it is. */
const stranger = { actor: "visitor" } as const;

const signIn = calling(stranger, answerSignIn).pipe(Effect.catchTag("Refusal", noRelease));
const runtimeVersion = Effect.gen(function* () {
  const { own } = yield* Versions;
  return LOCAL_BUILD ? ((yield* Bindings).PAKSHI_VERSION ?? own) : own;
});
const reviewRuntime = Effect.gen(function* () {
  const { versionOf } = yield* Versions;
  const local = LOCAL_BUILD && (yield* Bindings).PAKSHI_VERSION;
  return (release: number) => {
    const version = versionOf(release);
    return version === "local" && local ? local : version;
  };
});
const call = calling(
  stranger,
  Effect.flatten(forInstalled((modules) => answerStaff(modules, runtimeVersion, reviewRuntime))),
).pipe(Effect.catchTag("Refusal", noRelease));

/** A part of an upload travels by itself, so that the Runtime never holds it. */
const upload = calling(stranger, answerSignedIn(receivePart)).pipe(
  Effect.catchTag("Refusal", noRelease),
);

/** What Studio asks for. The Runtime only has these for a page of Studio. */
export const staffRoutes = [
  HttpRouter.route("POST", staffSignInPath, signIn),
  HttpRouter.route("POST", staffCallPath, call),
  HttpRouter.route("PUT", staffUploadPath, upload),
];
