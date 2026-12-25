import { createHash, timingSafeEqual } from "node:crypto";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Whether the Runtime asks. Its time to answer doesn't show how much of a wrong secret was right. */
export function knowsSecret({ headers }: Request, secret: string | undefined) {
  const given = headers.get("Authorization");
  return !!secret && !!given && timingSafeEqual(digest(given), digest(`Bearer ${secret}`));
}
