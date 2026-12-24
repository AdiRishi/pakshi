import { createAuthClient } from "@pakshi/auth/client";
import { z } from "zod";

const visitors = createAuthClient();

interface Refusal {
  status: number;
  code?: string | undefined;
}

class Refused extends Error {
  constructor(readonly reply: Refusal) {
    super(`Sign-in responded with ${reply.status}`);
  }
}

interface Reply<T> {
  data: T | null;
  error: Refusal | null;
}

async function accepted<T>(request: Promise<Reply<T>>) {
  const { data, error } = await request;
  if (error) throw new Refused(error);
  if (data === null) throw new Error("Sign-in sent an empty reply.");
  return data;
}

export function refusal(error: Error) {
  if (!(error instanceof Refused)) return "unavailable";
  const { status, code } = error.reply;
  if (code === "UNAUTHORIZED") return "signed-out";
  if (code === "SESSION_NOT_FRESH") return "stale";
  if (status === 429) return "throttled";
  return status >= 400 && status < 500 ? "invalid" : "unavailable";
}

export function isEmail(value: string) {
  return z.email().safeParse(value).success;
}

export async function getVisitor() {
  const { data, error } = await visitors.getSession();
  if (error) throw new Refused(error);
  return data?.user ?? null;
}

export interface Visitor {
  id: string;
  email: string;
}

async function startSession(email: string, request: Promise<Reply<object>>) {
  try {
    const reply = await accepted(request);
    return "twoFactorRedirect" in reply ? "second-step" : "signed-in";
  } catch (error) {
    // A code works once, so a reply lost after the server accepted it can't be retried.
    if (error instanceof Refused || (await getVisitor())?.email !== email.trim().toLowerCase())
      throw error;
    return "signed-in";
  }
}

export function requestCode(email: string) {
  return accepted(visitors.emailOtp.sendVerificationOtp({ email, type: "sign-in" }));
}

export function verifyCode(email: string, otp: string) {
  return startSession(email, visitors.signIn.emailOtp({ email, otp }));
}

export function signInWithPassword(email: string, password: string) {
  return startSession(email, visitors.signIn.email({ email, password }));
}

/** Proof of the second step. The kind doubles as the id of the field that takes it. */
export interface Factor {
  kind: "app-code" | "backup-code";
  value: string;
}

export function verifySecondStep(email: string, { kind, value: code }: Factor) {
  const { verifyTotp, verifyBackupCode } = visitors.twoFactor;
  return startSession(
    email,
    kind === "app-code" ? verifyTotp({ code }) : verifyBackupCode({ code }),
  );
}

export function signOut() {
  return accepted(visitors.signOut());
}

export async function getSecurity() {
  const [accounts, visitor] = await Promise.all([accepted(visitors.listAccounts()), getVisitor()]);
  return {
    passwordEnabled: accounts.some(({ providerId }) => providerId === "credential"),
    mfaEnabled: visitor?.twoFactorEnabled === true,
  };
}

export type Security = Awaited<ReturnType<typeof getSecurity>>;

export function requestPasswordCode(email: string) {
  return accepted(visitors.emailOtp.requestPasswordReset({ email }));
}

export function savePassword(input: { email: string; otp: string; password: string }) {
  return accepted(visitors.emailOtp.resetPassword(input));
}

export function deleteAccount(password?: string) {
  return accepted(visitors.deleteUser({ password }));
}

export async function startTwoStep(password?: string) {
  const setup = await accepted(visitors.twoFactor.enable({ password }));
  if (setup.method !== "totp") throw new Error("Expected a key for an authenticator app.");
  const secret = z.string().parse(new URL(setup.totpURI).searchParams.get("secret"));
  return { uri: setup.totpURI, secret, backupCodes: setup.backupCodes };
}

export type Authenticator = Awaited<ReturnType<typeof startTwoStep>>;

export async function confirmTwoStep(code: string) {
  await accepted(visitors.twoFactor.verifyTotp({ code }));
}

export async function replaceBackupCodes(password?: string) {
  return (await accepted(visitors.twoFactor.generateBackupCodes({ password }))).backupCodes;
}

export async function turnOffTwoStep(password?: string) {
  await accepted(visitors.twoFactor.disable({ password }));
}
