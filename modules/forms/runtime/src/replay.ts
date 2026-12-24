import type { Answers } from "@repo/forms-contract";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";

const encoder = new TextEncoder();

function canonicalAnswers(answers: Answers) {
  return JSON.stringify(
    Object.keys(answers)
      .sort()
      .map((id) => {
        const value = answers[id];
        return [id, Array.isArray(value) ? value.toSorted(Order.String) : value];
      }),
  );
}

export const sameAnswers = (a: Answers, b: Answers) => canonicalAnswers(a) === canonicalAnswers(b);

export const hashKey = (idempotencyKey: string) =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(idempotencyKey));
    return new Uint8Array(digest).toHex();
  });

/**
 * Recognises the answers of a deleted submission. The visitor's own key signs them and only
 * its hash is stored, so the database alone cannot confirm a guess at the answers.
 */
export const signAnswers = (idempotencyKey: string, receipt: string, answers: Answers) =>
  Effect.promise(async () => {
    const algorithm = { name: "HMAC", hash: "SHA-256" };
    const secret = encoder.encode(idempotencyKey);
    const key = await crypto.subtle.importKey("raw", secret, algorithm, false, ["sign"]);
    const message = encoder.encode(receipt + ":" + canonicalAnswers(answers));
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, message)).toHex();
  });
