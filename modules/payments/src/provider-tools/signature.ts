import { isSigned as check } from "@repo/definition/values";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/** Whether somebody who knows the secret made this signature: HMAC with SHA-256, in hexadecimal. */
export const isSigned = (secret: Redacted.Redacted, signature: string, text: string) =>
  Effect.promise(() => check(Redacted.value(secret), signature, text));
