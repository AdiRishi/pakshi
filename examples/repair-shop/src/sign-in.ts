class Refused extends Error {
  constructor(readonly status: number) {
    super(`Sign-in responded with ${status}`);
  }
}

async function post(action: string, body: Record<string, string>) {
  const response = await fetch(`/__pakshi/auth/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Refused(response.status);
}

export function requestCode(email: string) {
  return post("request-code", { email, locale: "en" });
}

export function verifyCode(email: string, code: string) {
  return post("verify-code", { email, code });
}

export function signOut() {
  return post("sign-out", {});
}

export function signInProblem(error: Error, invalid: string) {
  if (error instanceof Refused && error.status === 400) return invalid;
  if (error instanceof Refused && error.status === 429) {
    return "Too many attempts. Wait five minutes, then try again.";
  }
  return "We could not reach sign-in. Check your connection and try again.";
}
