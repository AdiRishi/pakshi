import { z } from "zod";

import type { Locale } from "./locale";

const session = z.object({ user: z.object({ email: z.string() }).nullable() });

export type Visitor = NonNullable<z.infer<typeof session>["user"]>;

class Refused extends Error {
  constructor(readonly status: number) {
    super(`Sign-in responded with ${status}`);
  }
}

export function refusal(error: Error) {
  if (error instanceof Refused && error.status === 400) return "invalid";
  if (error instanceof Refused && error.status === 429) return "throttled";
  return "unavailable";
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

export async function requestCode(email: string, locale: Locale) {
  await post("request-code", { email, locale });
}

/** Resolves to null when the code was right but the browser refused the session cookie. */
export async function verifyCode(email: string, code: string) {
  await post("verify-code", { email, code });
  return getVisitor();
}

export async function signOut() {
  await post("sign-out", {});
}
