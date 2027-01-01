import {
  RecoveryDecision,
  type RecoveryStart,
  type RecoveryStatus,
} from "@repo/definition/deployment-api";
import { day, minute } from "@repo/definition/time";
import { newSecret } from "@repo/definition/values";
import { Email } from "@repo/email";
import {
  Call,
  Database,
  hash,
  lineFor,
  rowsOf,
  Studio,
  type Thing,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { recoveredEmail, recoveryEmail, successorEmail } from "../emails.ts";
import { Signatures } from "../signatures.ts";
import { readCandidate, refused, stale, succession } from "./succession.ts";

// A standalone site has no host that could review a request. Its Runtime asks Cloudflare who the
// administrator is, and this keeps the request, the wait and each single-use authorization.

const proofLasts = 10 * minute;
const wait = day;
/** An old request says little about who can act today. */
const requestLasts = 8 * day;

type Decision = typeof RecoveryDecision.Type;
type Pending = NonNullable<(typeof RecoveryStatus.Type)["pending"]>;

const readRequest = rowsOf(
  Schema.Struct({
    id: Schema.String,
    member: Schema.String,
    ownership: Schema.Int,
    email: Schema.String,
    displaced: Schema.NullOr(Schema.String),
    requester: Schema.String,
    reason: Schema.String,
    requestedAt: Schema.Int,
    notice: Schema.String,
  }),
);
const readSetup = rowsOf(
  Schema.Struct({ ownership: Schema.Int, lastCompletedAt: Schema.NullOr(Schema.Int) }),
);

/** `notice` names the emails about the request, so that the Runtime can say what became of them. */
export const readRecovery = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [setup] = yield* readSetup(sql`SELECT ownership,
    (SELECT max(at) FROM staff_succession_receipts) AS lastCompletedAt
    FROM staff_setup WHERE initialized_at IS NOT NULL`);
  if (!setup)
    return yield* refused("Finish first-owner setup. This site has had no Studio owner yet.");
  const { ownership, lastCompletedAt } = setup;
  const [request] = yield* readRequest(sql`SELECT c.id, c.member, c.ownership, c.email,
    u.email AS displaced, r.requester, r.reason, r.requested_at AS requestedAt, r.notice
    FROM staff_recovery r JOIN staff_succession c ON c.id = r.claim
    LEFT JOIN staff_users u ON u.id = c.displaced`);
  if (!request) return { ownership, lastCompletedAt, request: null };
  const { id, requestedAt } = request;
  const found = yield* succession({ id, ownership, decision: { kind: "read" } });
  const expiresAt = requestedAt + requestLasts;
  const state: Pending["state"] =
    found.state === "frozen"
      ? "frozen"
      : found.state !== "pending"
        ? "changed"
        : expiresAt <= (yield* Clock.currentTimeMillis)
          ? "expired"
          : "open";
  return {
    ownership,
    lastCompletedAt,
    request: {
      ...request,
      state,
      deadline: requestedAt + wait,
      expiresAt,
      contacts: found.state === "pending" ? found.contacts : [],
      invitation: found.state === "pending" ? found.invitation : null,
    },
  };
}).pipe(transaction);

/** Runs before the administrator signs in and again after it, because the staff can change meanwhile. */
const check = Effect.fnUntraced(function* (decision: Decision, isNoticed: boolean) {
  const { ownership, request } = yield* readRecovery;
  if (decision.kind === "request") {
    if (request)
      return yield* refused(`Request ${request.id} is still there. Finish or cancel it first.`);
    if (!decision.reason.trim())
      return yield* refused("Explain why no Studio owner can make this change.");
    yield* readCandidate(decision);
    return { kind: "request", decision, ownership } as const;
  }
  if (request?.id !== decision.id) return yield* stale();
  if (request.state === "frozen")
    return yield* refused("A Studio owner objected to this request, so it is frozen.");
  if (decision.kind === "cancel") return { kind: "cancel", ownership, request } as const;
  if (request.state !== "open")
    return yield* refused(
      request.state === "expired"
        ? "This request is too old. Cancel it and make a new one."
        : "Studio access changed after this request. Cancel it and make a new one.",
    );
  if (request.deadline > (yield* Clock.currentTimeMillis))
    return yield* refused(
      `Owners can object until ${new Date(request.deadline).toISOString()}. Continue after that.`,
    );
  if (decision.kind === "finish") {
    if (!request.invitation?.accepted || request.invitation.id !== decision.invitation)
      return yield* stale();
    return { kind: "finish", decision, ownership, request } as const;
  }
  if ((request.invitation?.id ?? null) !== decision.previous) return yield* stale();
  if (!isNoticed && !decision.unnotified)
    return yield* refused(
      "No notice to the owners is confirmed. Contact any owner you can reach. To go on without a confirmed notice, add `--without-notice`.",
    );
  return { kind: "invite", decision, ownership, request } as const;
});

/** Only the newest authorization counts, and the Runtime keeps no secret of it in plain text. */
export const startRecovery = Effect.fn("startRecovery")(function* (
  { client, accountName, decision }: typeof RecoveryStart.Type,
  isNoticed: boolean,
) {
  const state = newSecret();
  const verifier = newSecret();
  const locked = yield* (yield* Signatures).lock(verifier);
  const digest = yield* hash(state);
  return yield* transaction(
    Effect.gen(function* () {
      yield* check(decision, isNoticed);
      const { sql } = yield* Database;
      const expiresAt = (yield* Clock.currentTimeMillis) + proofLasts;
      yield* sql`DELETE FROM staff_recovery_proofs`;
      yield* sql`INSERT INTO staff_recovery_proofs
        (state, verifier, client, account_name, decision, expires_at)
        VALUES (${digest}, ${locked}, ${client}, ${accountName}, ${JSON.stringify(decision)},
          ${expiresAt})`;
      return { state, verifier, expiresAt };
    }),
  );
});

const readProof = rowsOf(
  Schema.Struct({
    verifier: Schema.String,
    client: Schema.String,
    accountName: Schema.String,
    decision: Schema.fromJsonString(RecoveryDecision),
  }),
);

const notCurrent = () =>
  refused(
    "This Cloudflare authorization was used or replaced already, or has run out. Check the request and start again.",
  );

/**
 * Uses up the state before anybody asks Cloudflare, so a repeated reply can't run twice. The row
 * stays under the new name `attempt`. Whatever ends the authorization meanwhile deletes it.
 */
export const claimProof = Effect.fn("claimProof")(function* (state: string) {
  const { sql } = yield* Database;
  const attempt = newSecret();
  const [proof] = yield* readProof(sql`UPDATE staff_recovery_proofs SET state = ${attempt}
    WHERE state = ${yield* hash(state)} AND expires_at > ${yield* Clock.currentTimeMillis}
    RETURNING verifier, client, account_name AS accountName,
      decision`);
  if (!proof) return yield* notCurrent();
  return { ...proof, attempt, verifier: yield* (yield* Signatures).unlock(proof.verifier) };
});

const writeLine = Effect.fnUntraced(function* (
  kind: "request" | "approve" | "cancel",
  { member, email }: { readonly member: string; readonly email: string },
  note: string,
) {
  const thing: Thing = {
    kind: "member",
    needs: "staff.edit",
    id: member,
    name: email,
    address: email,
    note,
    fields: {},
  };
  const { statement } = yield* lineFor({
    operation: `staff.${kind}_recovery`,
    did: `staff.staff.did.staff.${kind}_recovery`,
    thing,
  });
  yield* statement;
});

/** `claimant` is the ID of the membership that Cloudflare confirmed for this one decision. */
export const decideRecovery = Effect.fn("decideRecovery")(function* (
  proof: Pick<Effect.Success<ReturnType<typeof claimProof>>, "attempt" | "decision">,
  claimant: string,
  isNoticed: boolean,
) {
  const { sql } = yield* Database;
  const [current] = yield* sql`DELETE FROM staff_recovery_proofs WHERE state = ${proof.attempt}
    AND expires_at > ${yield* Clock.currentTimeMillis} RETURNING state`;
  if (!current) return yield* notCurrent();
  const checked = yield* check(proof.decision, isNoticed);
  const { definition } = (yield* Call).release;
  const email = yield* Email;
  const site = definition.name;

  if (checked.kind === "request") {
    const { ownership, decision } = checked;
    const id = crypto.randomUUID();
    const begun = yield* succession({ id, ownership, decision });
    if (begun.state !== "pending") return yield* stale();
    const notice = crypto.randomUUID();
    const reason = decision.reason.trim();
    yield* sql`INSERT INTO staff_recovery (claim, requester, reason, requested_at, notice)
      VALUES (${id}, ${claimant}, ${reason}, ${yield* Clock.currentTimeMillis}, ${notice})`;
    const { request } = yield* readRecovery;
    if (!request) return yield* stale();
    yield* writeLine("request", request, `${reason} (${id}, Cloudflare membership ${claimant})`);
    if (definition.email) {
      const link = (yield* Studio).linkTo("/settings/team");
      for (const to of begun.contacts)
        yield* email.tellStaff(recoveryEmail, () => ({ site, email: request.email, link }), {
          to,
          communication: notice,
          secret: false,
        });
    }
    return null;
  }

  const { ownership, request } = checked;
  const { id } = request;
  const by = `(${id}, Cloudflare membership ${claimant})`;
  if (checked.kind === "cancel") {
    yield* succession({ id, ownership, decision: { kind: "cancel" } });
    yield* writeLine("cancel", request, by);
    return null;
  }
  if (claimant !== request.requester)
    return yield* refused(
      "Another Cloudflare administrator made this request. They have to continue it, or you can cancel it and make your own.",
    );
  if (checked.kind === "invite") {
    const { previous, handoff } = checked.decision;
    const invited = yield* succession({ id, ownership, decision: { kind: "invite", previous } });
    if (invited.state !== "pending" || !invited.invitation || !("url" in invited.invitation))
      return yield* stale();
    const { url, expiresAt } = invited.invitation;
    yield* writeLine(
      "approve",
      request,
      isNoticed ? by : `Went on without a confirmed notice to the owners. ${by}`,
    );
    if (handoff || !definition.email) return url;
    yield* email.tellStaff(successorEmail, () => ({ site, link: url }), {
      to: request.email,
      secret: { until: expiresAt },
    });
    return null;
  }
  const { invitation } = checked.decision;
  const done = yield* succession({ id, ownership, decision: { kind: "finish", invitation } });
  if (done.state !== "completed") return yield* stale();
  if (definition.email)
    for (const to of new Set([...request.contacts, request.email]))
      yield* email.tellStaff(recoveredEmail, () => ({ site, email: request.email }), {
        to,
        secret: false,
      });
  return null;
}, transaction);
