import type { R2Bucket } from "@cloudflare/workers-types";
import type { PaymentSession } from "@pakshi/payment-service";
import { Amount, Attempt, type PurchaseKey } from "@repo/checkout";
import { Schema } from "effect";

import type { Checkout, Paid } from "./checkouts.js";

export type Attempts = Pick<R2Bucket, "get" | "put">;
export const creditReceipt = (checkoutId: string) => "credit:" + checkoutId;
const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const ArchivedAttempt = Schema.Struct({
  ...Attempt.fields,
  cart: Schema.optionalKey(Schema.Struct({ key: hash, digest: hash })),
});
export interface Snapshot {
  readonly attempt: typeof ArchivedAttempt.Type;
  readonly sessionId: string | null;
}

const encode = Schema.encodeSync(Schema.fromJsonString(ArchivedAttempt));
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ArchivedAttempt));
const sameAttempt = Schema.toEquivalence(Attempt);
const absent = { onlyIf: new Headers({ "If-None-Match": "*" }) };

async function digest(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return new Uint8Array(hash).toHex();
}

async function key({ buyer, idempotencyKey }: PurchaseKey) {
  return "payments/keys/" + (await digest(JSON.stringify([buyer, idempotencyKey])));
}

async function read(bucket: Attempts, path: string) {
  const object = await bucket.get(path);
  return object && object.text();
}

async function bind(bucket: Attempts, path: string, value: string) {
  if (await bucket.put(path, value, absent)) return true;
  return (await read(bucket, path)) === value;
}

async function load(bucket: Attempts, checkoutId: string): Promise<Snapshot | null> {
  const json = await read(bucket, "payments/attempts/" + checkoutId);
  if (!json) return null;
  const attempt = decode(json);
  if (attempt.checkoutId !== checkoutId) throw new Error("Wrong checkout record.");
  const sessionId = await read(bucket, "payments/sessions/" + checkoutId);
  return { attempt, sessionId };
}

export async function byId(bucket: Attempts, checkoutId: string) {
  const saved = await load(bucket, checkoutId);
  if (!saved || (await read(bucket, await key(saved.attempt))) !== checkoutId) return null;
  return saved;
}

export async function recoveryMethod(bucket: Attempts, attempt: Attempt) {
  const saved = await byId(bucket, attempt.checkoutId);
  if (!saved || !sameAttempt(saved.attempt, attempt)) return null;
  return saved.sessionId ? { sessionId: saved.sessionId } : ("recover" as const);
}

export async function byKey(bucket: Attempts, scope: PurchaseKey) {
  const checkoutId = await read(bucket, await key(scope));
  if (checkoutId === null) return null;
  const snapshot = await load(bucket, checkoutId);
  if (
    !snapshot ||
    snapshot.attempt.buyer !== scope.buyer ||
    snapshot.attempt.idempotencyKey !== scope.idempotencyKey
  ) {
    throw new Error("Missing or inconsistent payment attempt.");
  }
  return snapshot;
}

interface CartRevision {
  readonly cartId: string;
  readonly revision: string;
}

function cartKey(buyer: string, { cartId, revision }: CartRevision) {
  return digest(JSON.stringify([buyer, cartId, revision]));
}

export async function claimedCart(bucket: Attempts, buyer: string, cart: CartRevision) {
  return (await read(bucket, "payments/carts/" + (await cartKey(buyer, cart)))) !== null;
}

async function original(bucket: Attempts, attempt: Attempt | Checkout) {
  const saved = await byId(bucket, attempt.checkoutId);
  if (!saved || !sameAttempt(saved.attempt, attempt)) return null;
  if ("status" in attempt && attempt.status === "paid") {
    const { checkoutId, sessionId, paymentId, terms } = attempt;
    if (terms.amount === 0) {
      if (paymentId !== creditReceipt(checkoutId) || sessionId !== paymentId) return null;
    } else if (
      sessionId !== saved.sessionId ||
      paymentId !== (await read(bucket, "payments/charges/" + checkoutId))
    ) {
      return null;
    }
  }
  return saved;
}

export async function cartEvidence(bucket: Attempts, attempt: Attempt | Checkout) {
  const saved = await original(bucket, attempt);
  if (!saved) return null;
  const { cart } = saved.attempt;
  if (!cart) return { kind: "paymentOnly" } as const;
  const body = await read(bucket, "payments/carts/" + cart.key);
  return body && (await digest(body)) === cart.digest ? ({ kind: "cart", body } as const) : null;
}

export async function preserve(
  bucket: Attempts,
  attempt: Attempt,
  cart?: CartRevision & { readonly body: string },
) {
  const { checkoutId } = attempt;
  let archived: Snapshot["attempt"] = attempt;
  if (cart) {
    // Competing quotes can share a cart revision even when the restored D1 has no claim.
    const key = await cartKey(attempt.buyer, cart);
    if (!(await bind(bucket, "payments/carts/" + key, cart.body))) return null;
    archived = { ...attempt, cart: { key, digest: await digest(cart.body) } };
  }
  if (!(await bind(bucket, "payments/attempts/" + checkoutId, encode(archived)))) return null;
  // Only the first writer of this key may open a session, even if D1 is rewound.
  const index = await key(attempt);
  if (await bucket.put(index, checkoutId, absent)) return "start";
  return (await read(bucket, index)) === checkoutId ? "recover" : null;
}

// Replaying a different checkout first must not change which purchase owns a provider reference.
async function bindReference(
  bucket: Attempts,
  { checkoutId, provider, merchant }: Attempt,
  kind: "sessions" | "charges",
  reference: string,
) {
  const identity = await digest(JSON.stringify([provider, merchant, reference]));
  return (
    (await bind(bucket, `payments/owners/${kind}/${identity}`, checkoutId)) &&
    bind(bucket, `payments/${kind}/${checkoutId}`, reference)
  );
}

export async function remember(bucket: Attempts, attempt: Attempt, session: PaymentSession) {
  const { checkoutId } = attempt;
  const saved = await load(bucket, checkoutId);
  if (!saved || !sameAttempt(saved.attempt, attempt)) return false;
  if (saved.sessionId !== null) {
    if (saved.sessionId !== session.id) return false;
  } else if (!(await bindReference(bucket, attempt, "sessions", session.id))) return false;
  const path = "payments/charges/" + checkoutId;
  const paid = await read(bucket, path);
  if (paid !== null) return session.status === "paid" && paid === session.paymentId;
  return session.status !== "paid" || bindReference(bucket, attempt, "charges", session.paymentId);
}

const Reservation = Schema.Struct({
  idempotencyKey: Schema.NonEmptyString,
  reference: Schema.NonEmptyString,
  amount: Amount,
  createdAt: Schema.Natural,
});
const sameReservation = Schema.toEquivalence(Reservation);
const reservations = Schema.fromJsonString(Schema.Array(Reservation));
const decodeReservations = Schema.decodeUnknownSync(reservations);
const encodeReservations = Schema.encodeSync(reservations);

export const Refund = Schema.Struct({
  ...Reservation.fields,
  amount: Schema.Natural,
  refundId: Schema.NullOr(Schema.NonEmptyString),
  status: Schema.Literals(["pending", "succeeded", "failed"]),
});
export type Refund = typeof Refund.Type;
const decodeOutcome = Schema.decodeUnknownSync(Schema.Literals(["succeeded", "failed"]));

const reversal = Schema.fromJsonString(
  Schema.Struct({
    ...Refund.fields,
    amount: Schema.Literal(0),
    refundId: Schema.NonEmptyString,
    status: Schema.Literal("succeeded"),
  }),
);
const encodeReversal = Schema.encodeSync(reversal);
const decodeReversal = Schema.decodeUnknownSync(reversal);

export async function reverseCredit(bucket: Attempts, payment: Paid, refund: Refund) {
  if ((await cartEvidence(bucket, payment))?.kind !== "cart") return null;
  const { checkoutId } = payment;
  const saved = {
    ...refund,
    amount: 0,
    refundId: creditReceipt(checkoutId),
    status: "succeeded",
  } as const;
  return (await bind(bucket, "payments/reversals/" + checkoutId, encodeReversal(saved)))
    ? saved
    : null;
}

async function receipt(bucket: Attempts, reservation: typeof Reservation.Type): Promise<Refund> {
  const { reference } = reservation;
  const refundId = await read(bucket, "payments/refund-ids/" + reference);
  const outcome = refundId && (await read(bucket, "payments/outcomes/" + reference));
  return { ...reservation, refundId, status: outcome ? decodeOutcome(outcome) : "pending" };
}

export async function refunds(bucket: Attempts, { checkoutId, terms }: Attempt) {
  if (terms.amount === 0) {
    const json = await read(bucket, "payments/reversals/" + checkoutId);
    if (json === null) return [];
    const saved = decodeReversal(json);
    if (saved.refundId !== creditReceipt(checkoutId)) throw new Error("Wrong credit reversal.");
    return [saved];
  }
  const json = await read(bucket, "payments/refunds/" + checkoutId);
  return json ? Promise.all(decodeReservations(json).map((item) => receipt(bucket, item))) : [];
}

export async function reserveRefund(bucket: Attempts, payment: Paid, refund: Refund) {
  const { checkoutId, terms } = payment;
  if (!(await original(bucket, payment))) return null;
  const path = "payments/refunds/" + checkoutId;
  for (;;) {
    const index = await bucket.get(path);
    const saved = index ? decodeReservations(await index.text()) : [];
    const existing = saved.find((item) => item.idempotencyKey === refund.idempotencyKey);
    if (existing) return sameReservation(existing, refund) ? receipt(bucket, existing) : null;
    let remaining = terms.amount;
    for (const item of saved) {
      if ((await read(bucket, "payments/outcomes/" + item.reference)) !== "failed")
        remaining -= item.amount;
    }
    if (refund.amount > remaining) return null;
    const condition = index ? { onlyIf: { etagMatches: index.etag } } : absent;
    if (await bucket.put(path, encodeReservations([...saved, refund]), condition)) return refund;
  }
}

export async function identifyRefund(
  bucket: Attempts,
  checkoutId: string,
  reference: string,
  refundId: string,
) {
  const path = "payments/refund-references/" + checkoutId + "/" + (await digest(refundId));
  return (
    (await bind(bucket, path, reference)) &&
    bind(bucket, "payments/refund-ids/" + reference, refundId)
  );
}

export function settleRefund(bucket: Attempts, reference: string, status: "succeeded" | "failed") {
  return bind(bucket, "payments/outcomes/" + reference, status);
}
