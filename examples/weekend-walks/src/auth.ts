import { z } from "zod";

import type { Locale } from "./locale";

const user = z.object({ id: z.string(), email: z.string() });
const session = z.object({ user: user.nullable() });
const signIn = z.union([z.object({ mfaRequired: z.literal(true) }), z.object({ user })]);
const security = z.object({ passwordEnabled: z.boolean(), mfaEnabled: z.boolean() });
const authenticator = z.object({ uri: z.string(), secret: z.string() });
const backup = z.object({ recoveryCodes: z.array(z.string()) });

export type Visitor = z.infer<typeof user>;
export type Security = z.infer<typeof security>;
export type Authenticator = z.infer<typeof authenticator>;

class Refused extends Error {
  constructor(readonly status: number) {
    super(`Sign-in responded with ${status}`);
  }
}

export function refusal(error: Error) {
  if (error instanceof Refused && error.status === 400) return "invalid";
  if (error instanceof Refused && error.status === 401) return "signed-out";
  if (error instanceof Refused && error.status === 429) return "throttled";
  return "unavailable";
}

export function isEmail(value: string) {
  return z.email().safeParse(value).success;
}

async function call(action: string, init: RequestInit) {
  const response = await fetch(`/__pakshi/auth/${action}`, init);
  if (!response.ok) throw new Refused(response.status);
  return response;
}

function post(action: string, body: Record<string, string>) {
  return call(action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function getVisitor() {
  const response = await call("session", { cache: "no-store" });
  return session.parse(await response.json()).user;
}

async function startSession(email: string, action: string, body: Record<string, string>) {
  try {
    const reply = signIn.parse(await (await post(action, body)).json());
    return "mfaRequired" in reply ? "second-step" : "signed-in";
  } catch (error) {
    // A code works once, so a reply lost after the server accepted it can't be retried.
    if (error instanceof Refused || (await getVisitor())?.email !== email.trim().toLowerCase())
      throw error;
    return "signed-in";
  }
}

export async function requestCode(email: string, locale: Locale) {
  await post("request-code", { email, locale });
}

export function verifyCode(email: string, code: string) {
  return startSession(email, "verify-code", { email, code });
}

export function signInWithPassword(email: string, password: string) {
  return startSession(email, "sign-in-password", { email, password });
}

export function verifySecondStep(email: string, code: string) {
  return startSession(email, "verify-mfa", { code });
}

export async function signOut() {
  await post("sign-out", {});
}

export async function getSecurity() {
  const response = await call("security", { cache: "no-store" });
  return security.parse(await response.json());
}

export async function requestSecurityCode(purpose: "password" | "enroll", locale: Locale) {
  await post("request-security-code", { purpose, locale });
}

export async function savePassword(input: { code: string; password: string; factor?: string }) {
  await post("set-password", input);
}

export async function startTwoStep(code: string) {
  const response = await post("enroll-mfa", { code });
  return authenticator.parse(await response.json());
}

export async function confirmTwoStep(code: string) {
  try {
    const response = await post("confirm-mfa", { code });
    return backup.parse(await response.json()).recoveryCodes;
  } catch (error) {
    if (error instanceof Refused && error.status === 410) return null;
    throw error;
  }
}

export async function replaceBackupCodes(code: string) {
  const response = await post("rotate-recovery-codes", { code });
  return backup.parse(await response.json()).recoveryCodes;
}

export async function turnOffTwoStep(code: string) {
  await post("disable-mfa", { code });
}
