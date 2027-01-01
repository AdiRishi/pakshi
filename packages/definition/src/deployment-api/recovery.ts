import * as Schema from "effect/Schema";

import { SuccessionId } from "./succession.ts";

/** The operator registers exactly this address on their private Cloudflare OAuth client. */
export const recoveryCallback = new URL("http://127.0.0.1:35569/confirm");

/** One reviewed step. Cloudflare has to confirm the administrator again for each. */
export const RecoveryDecision = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("request"),
    email: Schema.String,
    displaced: Schema.NullOr(Schema.String),
    reason: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
  }),
  Schema.Struct({
    kind: Schema.Literal("invite"),
    id: SuccessionId,
    previous: Schema.NullOr(SuccessionId),
    /** Gives the operator the link instead of emailing it. */
    handoff: Schema.Boolean,
    /** The operator confirms the case although no notice is known to have gone out. */
    unnotified: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("finish"),
    id: SuccessionId,
    invitation: SuccessionId,
  }),
  Schema.Struct({ kind: Schema.Literal("cancel"), id: SuccessionId }),
]);

export const RecoveryStart = Schema.Struct({
  client: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._-]{6,160}$/u)),
  /** Narrows Cloudflare's answer. The Runtime compares the ID of its own account. */
  accountName: Schema.NonEmptyString,
  decision: RecoveryDecision,
});

export const RecoveryProof = Schema.Struct({
  state: Schema.NonEmptyString,
  code: Schema.RedactedFromValue(Schema.NonEmptyString),
});

const RecoveryCase = Schema.Struct({
  id: SuccessionId,
  email: Schema.String,
  displaced: Schema.NullOr(Schema.String),
  reason: Schema.String,
  requestedAt: Schema.Int,
  /** Nobody can be invited before this. */
  deadline: Schema.Int,
  expiresAt: Schema.Int,
  state: Schema.Literals(["open", "frozen", "changed", "expired"]),
  invitation: Schema.NullOr(
    Schema.Struct({ id: SuccessionId, expiresAt: Schema.Int, accepted: Schema.Boolean }),
  ),
  notices: Schema.Struct({ accepted: Schema.Int, waiting: Schema.Int, failed: Schema.Int }),
});

export const RecoveryStatus = Schema.Struct({
  account: Schema.String,
  studio: Schema.String,
  pending: Schema.NullOr(RecoveryCase),
  lastCompletedAt: Schema.NullOr(Schema.Int),
});

export const RecoveryOutcome = Schema.Struct({
  status: RecoveryStatus,
  /** The successor's one-time link, if the operator has to hand it over. */
  url: Schema.NullOr(Schema.String),
});
