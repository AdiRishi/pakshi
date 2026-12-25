/** Compares without telling an attacker, by the time it takes, how much they had right. */
export async function hasBearer(authorization: string | undefined, secret: string) {
  const digest = (text: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const [given, wanted] = await Promise.all([
    digest(authorization ?? ""),
    digest(`Bearer ${secret}`),
  ]);
  return crypto.subtle.timingSafeEqual(given, wanted);
}
