import { staffCallPath, staffSignInPath, staffUploadPath } from "@repo/definition/hosting";
import { receivePart } from "@repo/files/runtime";
import type { Refusal } from "@repo/module/runtime";
import { answerSignedIn, answerSignIn, answerStaff } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { calling } from "../calling.ts";
import { modules } from "../modules.ts";

/** Before the first deployment has finished. */
const noRelease = ({ message }: Refusal) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message }, { status: 503 }));

/** Whoever asks is nobody with rights until the staff module has found out who it is. */
const stranger = { actor: "visitor" } as const;

const signIn = calling(stranger, answerSignIn).pipe(Effect.catchTag("Refusal", noRelease));
const call = calling(stranger, answerStaff(modules)).pipe(Effect.catchTag("Refusal", noRelease));

/** A part of an upload travels by itself, so that the Runtime never holds it. */
const upload = calling(stranger, answerSignedIn(receivePart)).pipe(
  Effect.catchTag("Refusal", noRelease),
);

/** What Studio asks for. The Runtime only has these for a page of Studio. */
export const staffRoutes = Layer.mergeAll(
  HttpRouter.add("POST", staffSignInPath, signIn),
  HttpRouter.add("POST", staffCallPath, call),
  HttpRouter.add("PUT", staffUploadPath, upload),
);

/** In place of them for a page of any other address, also of the site itself. */
export const onlyStudio = HttpRouter.add(
  "*",
  "/staff/*",
  HttpServerResponse.jsonUnsafe(
    { failed: "Only Studio's own pages can ask this." },
    { status: 403 },
  ),
);
