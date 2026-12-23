import { Answers } from "@repo/forms-contract";
import { Order, Schema } from "effect";

const decodeAnswers = Schema.decodeSync(Schema.fromJsonString(Answers));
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

export async function hashKey(key: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(key));
  return new Uint8Array(digest).toHex();
}

async function replayKey(secret: string | undefined) {
  if (!secret) throw new Error("Forms requires a replay secret for deleted submissions.");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function message(receipt: string, answers: Answers) {
  return encoder.encode("pakshi/forms/replay/v1:" + receipt + ":" + canonicalAnswers(answers));
}

export type Previous = { receipt: string; owner: string } & (
  | { answers: string; answers_mac: null }
  | { answers: null; answers_mac: string }
);

export async function matches(previous: Previous, answers: Answers, secret: string | undefined) {
  if (previous.answers !== null) {
    return canonicalAnswers(decodeAnswers(previous.answers)) === canonicalAnswers(answers);
  }
  return crypto.subtle.verify(
    "HMAC",
    await replayKey(secret),
    Uint8Array.fromHex(previous.answers_mac),
    message(previous.receipt, answers),
  );
}

export interface Candidate {
  receipt: string;
  idempotency_key: string;
  answers: string;
}

export async function fingerprints(rows: Candidate[], secret: string | undefined) {
  const key = await replayKey(secret);
  const entries = await Promise.all(
    rows.map(async ({ receipt, idempotency_key, answers }) => {
      const keyHash = await hashKey(idempotency_key);
      const mac = await crypto.subtle.sign("HMAC", key, message(receipt, decodeAnswers(answers)));
      return [receipt, { keyHash, answersMac: new Uint8Array(mac).toHex() }] as const;
    }),
  );
  return JSON.stringify(Object.fromEntries(entries));
}
