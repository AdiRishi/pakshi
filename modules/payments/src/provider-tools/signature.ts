import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

const encoder = new TextEncoder();

/** Whether somebody who knows the secret made this signature: HMAC with SHA-256, in hexadecimal. */
export const isSigned = (secret: Redacted.Redacted, signature: string, text: string) =>
  Effect.promise(async () => {
    if (!/^[\da-f]{64}$/iu.test(signature)) return false;
    const algorithm = { name: "HMAC", hash: "SHA-256" };
    const bytes = encoder.encode(Redacted.value(secret));
    const key = await crypto.subtle.importKey("raw", bytes, algorithm, false, ["verify"]);
    return crypto.subtle.verify("HMAC", key, Uint8Array.fromHex(signature), encoder.encode(text));
  });
