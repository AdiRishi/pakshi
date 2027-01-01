import { offline } from "@repo/definition/texts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Refusal } from "./refusal.ts";

export type Submission = "email" | "form" | "action";
export type Verification = "verified" | "rejected" | "expired" | "unavailable" | "limited";

export interface Challenge {
  readonly hostname: string;
  readonly action: string;
  readonly token: string;
}

export interface Verifier {
  sitekey(hostname: string): Promise<string | null>;
  verify(challenge: Challenge): Promise<Verification>;
  record(operation: Submission, outcome: Verification, at: number): Promise<void>;
}

export const Turnstile = Context.Reference<Verifier | null>("@repo/module/Turnstile", {
  defaultValue: () => null,
});

const Result = Schema.Struct({
  success: Schema.Boolean,
  action: Schema.optionalKey(Schema.String),
  hostname: Schema.optionalKey(Schema.String),
  "error-codes": Schema.optionalKey(Schema.Array(Schema.String)),
});
const read = Schema.decodeUnknownSync(Result);

/** Cloudflare can accept concurrent redemptions. Only retry verification, never the submission. */
export async function siteverify(
  secret: string,
  { hostname, action, token }: Challenge,
  send: typeof fetch = fetch,
): Promise<Verification> {
  if (!token || token.length > 2048) return "rejected";
  const body = new URLSearchParams({
    secret,
    response: token,
    idempotency_key: crypto.randomUUID(),
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await send("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body,
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (!response.ok) continue;
      const result = read(await response.json());
      if (result.success)
        return result.hostname === hostname && result.action === action ? "verified" : "rejected";
      const errors = result["error-codes"] ?? [];
      if (errors.includes("timeout-or-duplicate")) return "expired";
      if (errors.includes("invalid-input-response") || errors.includes("missing-input-response"))
        return "rejected";
      if (!errors.includes("internal-error")) return "unavailable";
    } catch {
      // A lost response may already have consumed the token.
    }
  }
  return "unavailable";
}

export const recordVerification = Effect.fnUntraced(function* (
  operation: Submission,
  outcome: Verification,
) {
  const service = yield* Turnstile;
  if (!service) return;
  const at = yield* Clock.currentTimeMillis;
  yield* Effect.ignore(Effect.tryPromise(() => service.record(operation, outcome, at)));
});

export const verifySubmission = Effect.fnUntraced(function* (
  operation: Submission,
  challenge: Challenge,
) {
  const service = yield* Turnstile;
  const outcome =
    !challenge.token || challenge.token.length > 2048
      ? "rejected"
      : service
        ? yield* Effect.tryPromise(() => service.verify(challenge)).pipe(
            Effect.orElseSucceed(() => "unavailable" as const),
          )
        : "unavailable";
  yield* recordVerification(operation, outcome);
  if (outcome === "verified") return;
  const unavailable = outcome === "unavailable";
  return yield* new Refusal({
    code: unavailable ? "condition" : "invalid",
    message: unavailable ? "Verification is unavailable." : "Verification failed or expired.",
    says: offline.said(unavailable ? "unavailable" : "rejected"),
  });
});
