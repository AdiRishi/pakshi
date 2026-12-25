import type { Refusal } from "@repo/runtime";
import { answerSignIn, answerStaff } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { calling } from "../calling.ts";
import { modules } from "../modules.ts";

/** Before the first deployment has finished. */
const noRelease = ({ message }: Refusal) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message }, { status: 503 }));

const signIn = calling({}, answerSignIn).pipe(Effect.catchTag("Refusal", noRelease));
const call = calling({}, answerStaff(modules.flatMap(({ staff }) => staff ?? []))).pipe(
  Effect.catchTag("Refusal", noRelease),
);

/** What Studio asks for. Only the Runtime's own address has these, and the site's never does. */
export const staffRoutes = Layer.mergeAll(
  HttpRouter.add("POST", "/staff/sign-in", signIn),
  HttpRouter.add("POST", "/staff/call", call),
);
