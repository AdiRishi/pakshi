import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import {
  constantTimeEqual,
  generateRandomString,
  makeSignature,
  symmetricDecrypt,
  symmetricEncrypt,
} from "better-auth/crypto";

import type { Directory } from "./directory.ts";

export const codeLifetimeSeconds = 300;
const expiresAt = () => Date.now() + codeLifetimeSeconds * 1000;

export async function initializeFactors(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS site_factor (
      userId TEXT PRIMARY KEY REFERENCES site_user(id) ON DELETE CASCADE,
      state TEXT NOT NULL
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS site_enrollment (
      sessionId TEXT PRIMARY KEY REFERENCES site_session(id) ON DELETE CASCADE,
      secret TEXT NOT NULL, expiresAt INTEGER NOT NULL, attempts INTEGER NOT NULL
    ) STRICT`),
    db.prepare(`CREATE TABLE IF NOT EXISTS site_factor_session (
      sessionId TEXT PRIMARY KEY REFERENCES site_session(id) ON DELETE CASCADE,
      challenge TEXT UNIQUE, expiresAt INTEGER, attempts INTEGER
    ) STRICT`),
  ]);
}

interface Factor {
  secret: string;
  lastStep: number;
  recoveryCodes: string[];
}

function recoveryCodes() {
  const part = () => generateRandomString(6, "a-z", "0-9");
  return Array.from({ length: 10 }, () => `${part()}-${part()}-${part()}`);
}

async function matchStep(secret: string, code: string) {
  const otp = createOTP(secret);
  const now = Math.floor(Date.now() / 30_000);
  let matched = -1;
  for (const step of [now - 1, now, now + 1]) {
    if (constantTimeEqual(await otp.hotp(step), code)) matched = step;
  }
  return matched;
}

export interface Visitor {
  id: string;
  email: string;
  sessionId: string;
}

export function factors({ db, secret: key, origin }: Directory) {
  const seal = (data: string) => symmetricEncrypt({ key, data });
  const open = (data: string) => symmetricDecrypt({ key, data });
  const digest = (token: string) => makeSignature(`site-challenge:${token}`, key);

  function passwordHash(email: string) {
    return db
      .prepare(`SELECT a.password FROM site_account a JOIN site_user u ON a.userId = u.id
        WHERE u.email = ? AND a.providerId = 'credential' AND a.accountId = u.id`)
      .bind(email.toLowerCase())
      .first<string>("password");
  }

  async function discardSession(token: string) {
    await db.prepare("DELETE FROM site_session WHERE token = ?").bind(token).run();
  }

  async function beginPasswordChange({ id, sessionId }: Visitor, enrolled: boolean) {
    // Better Auth writes the password outside D1's batch. Revoke first so a failed
    // revocation cannot leave a changed credential with active old sessions.
    const authorized = `EXISTS (SELECT 1 FROM site_session WHERE userId = ?1 AND id = ?2)
      AND EXISTS (SELECT 1 FROM site_factor WHERE userId = ?1) = ?3`;
    const params = [id, sessionId, Number(enrolled)];
    const [check] = await db.batch([
      db.prepare(`SELECT 1 WHERE ${authorized}`).bind(...params),
      db
        .prepare(`DELETE FROM site_enrollment WHERE sessionId = ?2 AND ${authorized}`)
        .bind(...params),
      db
        .prepare(`DELETE FROM site_session WHERE userId = ?1 AND id <> ?2 AND ${authorized}`)
        .bind(...params),
    ]);
    return check?.results.length === 1;
  }

  async function finishPasswordChange({ id, sessionId }: Visitor) {
    // A sign-in may have completed while Better Auth was writing the new password.
    await db
      .prepare("DELETE FROM site_session WHERE userId = ? AND id <> ?")
      .bind(id, sessionId)
      .run();
  }

  async function status({ id, sessionId }: Visitor) {
    return db
      .prepare(`SELECT
      EXISTS(SELECT 1 FROM site_account WHERE userId = ?1 AND providerId = 'credential'
        AND accountId = ?1 AND password IS NOT NULL) AS passwordEnabled,
      EXISTS(SELECT 1 FROM site_factor WHERE userId = ?1) AS mfaEnabled,
      EXISTS(SELECT 1 FROM site_factor_session WHERE sessionId = ?2 AND challenge IS NULL) AS verified
      FROM site_session WHERE id = ?2 AND userId = ?1`)
      .bind(id, sessionId)
      .first<{ passwordEnabled: number; mfaEnabled: number; verified: number }>();
  }

  async function challenge(token: string, cookie: string) {
    const pending = `pending-${await seal(cookie)}`;
    const [, inserted] = await db.batch([
      db
        .prepare(`DELETE FROM site_session WHERE id IN
        (SELECT sessionId FROM site_factor_session WHERE expiresAt <= ?)`)
        .bind(Date.now()),
      db
        .prepare(`INSERT INTO site_factor_session (sessionId, challenge, expiresAt, attempts)
        SELECT id, ?, ?, 0 FROM site_session WHERE token = ?`)
        .bind(await digest(pending), expiresAt(), token),
    ]);
    return inserted?.meta.changes ? pending : null;
  }

  async function cancel(pending: string) {
    await db
      .prepare(`DELETE FROM site_session WHERE id =
      (SELECT sessionId FROM site_factor_session WHERE challenge = ?)`)
      .bind(await digest(pending))
      .run();
  }

  async function attempt(pending: string) {
    const hash = await digest(pending);
    const session = await db
      .prepare(`UPDATE site_factor_session SET attempts = attempts + 1
      WHERE challenge = ? AND expiresAt > ? AND attempts < 3 RETURNING sessionId`)
      .bind(hash, Date.now())
      .first<string>("sessionId");
    if (!session) {
      const exhausted = await db
        .prepare(
          "SELECT 1 FROM site_factor_session WHERE challenge = ? AND attempts >= 3 AND expiresAt > ?",
        )
        .bind(hash, Date.now())
        .first();
      return exhausted ? "limited" : "invalid";
    }
    const visitor = await db
      .prepare(`SELECT u.id, u.email, s.id AS sessionId
      FROM site_session s JOIN site_user u ON s.userId = u.id WHERE s.id = ?`)
      .bind(session)
      .first<Visitor>();
    if (!visitor) return "invalid";
    return { visitor, hash };
  }

  async function enroll({ email, sessionId }: Visitor) {
    const secret = generateRandomString(32, "a-z", "A-Z", "0-9");
    await db
      .prepare(`INSERT OR REPLACE INTO site_enrollment (sessionId, secret, expiresAt, attempts)
      VALUES (?, ?, ?, 0)`)
      .bind(sessionId, await seal(secret), expiresAt())
      .run();
    return {
      uri: createOTP(secret).url(new URL(origin).host, email),
      secret: base32.encode(secret, { padding: false }),
    };
  }

  async function confirm(visitor: Visitor, code: string) {
    const { id, sessionId } = visitor;
    const enrollment = await db
      .prepare(`UPDATE site_enrollment SET attempts = attempts + 1
      WHERE sessionId = ? AND expiresAt > ? AND attempts < 3 RETURNING secret, attempts`)
      .bind(sessionId, Date.now())
      .first<{ secret: string; attempts: number }>();
    if (!enrollment) return "expired";
    const encrypted = enrollment.secret;
    const secret = await open(encrypted);
    const lastStep = await matchStep(secret, code);
    if (lastStep < 0) return enrollment.attempts === 3 ? "expired" : "invalid";
    const factor = { secret, lastStep, recoveryCodes: recoveryCodes() };
    const state = await seal(JSON.stringify(factor));
    // Each changes() checks the preceding statement within the same atomic D1 batch.
    const [insert] = await db.batch([
      db
        .prepare(`INSERT OR IGNORE INTO site_factor (userId, state)
        SELECT ?, ? FROM site_enrollment WHERE sessionId = ? AND secret = ? AND expiresAt > ?`)
        .bind(id, state, sessionId, encrypted, Date.now()),
      db
        .prepare(`INSERT INTO site_factor_session (sessionId) SELECT ? WHERE changes() = 1`)
        .bind(sessionId),
      db
        .prepare("DELETE FROM site_enrollment WHERE sessionId = ? AND changes() = 1")
        .bind(sessionId),
      db
        .prepare("DELETE FROM site_session WHERE userId = ? AND id <> ? AND changes() = 1")
        .bind(id, sessionId),
    ]);
    return insert?.meta.changes ? { recoveryCodes: factor.recoveryCodes } : "expired";
  }

  type Action = { kind: "login"; hash: string } | { kind: "password" | "disable" | "rotate" };

  async function verify(visitor: Visitor, code: string, action: Action) {
    const { id, sessionId } = visitor;
    const state = await db
      .prepare("SELECT state FROM site_factor WHERE userId = ?")
      .bind(id)
      .first<string>("state");
    if (!state) return "invalid";
    const factor: Factor = JSON.parse(await open(state));
    if (code.length === 6) {
      const step = await matchStep(factor.secret, code);
      if (step <= factor.lastStep) return "invalid";
      factor.lastStep = step;
    } else {
      const remaining = factor.recoveryCodes.filter((value) => !constantTimeEqual(value, code));
      if (remaining.length === factor.recoveryCodes.length) return "invalid";
      factor.recoveryCodes = remaining;
    }
    if (action.kind === "rotate") factor.recoveryCodes = recoveryCodes();

    // Compare the original ciphertext so parallel attempts cannot both spend the same proof.
    const next = await seal(JSON.stringify(factor));
    const challenge = action.kind === "login" ? action.hash : null;
    const updates = [
      db
        .prepare(`UPDATE site_factor SET state = ? WHERE userId = ? AND state = ?
        AND EXISTS (SELECT 1 FROM site_factor_session
          WHERE sessionId = ? AND challenge IS ? AND (expiresAt IS NULL OR expiresAt > ?))`)
        .bind(next, id, state, sessionId, challenge, Date.now()),
    ];
    if (action.kind === "login") {
      updates.push(
        db
          .prepare(`UPDATE site_factor_session SET challenge = NULL, expiresAt = NULL, attempts = NULL
        WHERE sessionId = ? AND changes() = 1`)
          .bind(sessionId),
      );
    } else if (action.kind !== "password") {
      updates.push(
        db
          .prepare("DELETE FROM site_session WHERE userId = ? AND id <> ? AND changes() = 1")
          .bind(id, sessionId),
      );
      if (action.kind === "disable") {
        updates.push(
          db.prepare("DELETE FROM site_factor WHERE userId = ? AND state = ?").bind(id, next),
          db
            .prepare("DELETE FROM site_factor_session WHERE sessionId = ? AND changes() = 1")
            .bind(sessionId),
        );
      }
    }
    const [spent, promoted] = await db.batch(updates);
    if (!spent?.meta.changes || (action.kind === "login" && !promoted?.meta.changes))
      return "invalid";
    return { recoveryCodes: factor.recoveryCodes };
  }

  return {
    status,
    challenge,
    cancel,
    attempt,
    enroll,
    confirm,
    verify,
    passwordHash,
    discardSession,
    beginPasswordChange,
    finishPasswordChange,
    sessionCookie: (pending: string) => open(pending.slice("pending-".length)),
  };
}
