import type { R2Bucket } from "@cloudflare/workers-types";
import type { PaymentSession } from "@pakshi/payment-service";
import { Attempt, type PurchaseKey } from "@repo/checkout";
import { Schema } from "effect";

export type Attempts = Pick<R2Bucket, "get" | "put">;

const Snapshot = Schema.Struct({
  attempt: Attempt,
  sessionId: Schema.NullOr(Schema.NonEmptyString),
  paymentId: Schema.NullOr(Schema.NonEmptyString),
});
export type Snapshot = typeof Snapshot.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Snapshot));
const encode = Schema.encodeSync(Schema.fromJsonString(Snapshot));
const sameAttempt = Schema.toEquivalence(Attempt);
const absent = { onlyIf: new Headers({ "If-None-Match": "*" }) };

function path(checkoutId: string) {
  return "payments/attempts/" + checkoutId;
}

async function key({ buyer, idempotencyKey }: PurchaseKey) {
  const bytes = new TextEncoder().encode(JSON.stringify([buyer, idempotencyKey]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "payments/keys/" + new Uint8Array(digest).toHex();
}

export async function byId(bucket: Attempts, checkoutId: string) {
  const object = await bucket.get(path(checkoutId));
  if (!object) return null;
  const snapshot = decode(await object.text());
  if (snapshot.attempt.checkoutId !== checkoutId) throw new Error("Wrong checkout record.");
  return snapshot;
}

export async function byKey(bucket: Attempts, scope: PurchaseKey) {
  const pointer = await bucket.get(await key(scope));
  if (!pointer) return null;
  const snapshot = await byId(bucket, await pointer.text());
  if (
    !snapshot ||
    snapshot.attempt.buyer !== scope.buyer ||
    snapshot.attempt.idempotencyKey !== scope.idempotencyKey
  ) {
    throw new Error("Missing or inconsistent payment attempt.");
  }
  return snapshot;
}

export async function preserve(bucket: Attempts, attempt: Attempt) {
  const { checkoutId } = attempt;
  const initial: Snapshot = { attempt, sessionId: null, paymentId: null };
  const created = await bucket.put(path(checkoutId), encode(initial), absent);
  if (!created) {
    const saved = await byId(bucket, checkoutId);
    if (!saved || !sameAttempt(saved.attempt, attempt)) return null;
  }

  // Only the first writer of this key may open a session, even if D1 is rewound.
  const index = await key(attempt);
  if (await bucket.put(index, checkoutId, absent)) return "start";
  const pointer = await bucket.get(index);
  return (await pointer?.text()) === checkoutId ? "recover" : null;
}

export async function remember(bucket: Attempts, attempt: Attempt, session: PaymentSession) {
  const name = path(attempt.checkoutId);
  for (;;) {
    const object = await bucket.get(name);
    if (!object) return false;
    const saved = decode(await object.text());
    if (!sameAttempt(saved.attempt, attempt)) return false;
    if (saved.sessionId !== null && saved.sessionId !== session.id) return false;
    const paymentId = session.status === "paid" ? session.paymentId : null;
    if (saved.paymentId !== null && saved.paymentId !== paymentId) return false;
    if (saved.sessionId === session.id && saved.paymentId === paymentId) return true;
    const value: Snapshot = { ...saved, sessionId: session.id, paymentId };
    const updated = await bucket.put(name, encode(value), {
      onlyIf: { etagMatches: object.etag },
    });
    if (updated) return true;
  }
}
