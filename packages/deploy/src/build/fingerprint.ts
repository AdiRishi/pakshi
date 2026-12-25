import { createHash } from "node:crypto";

/** The same for the same content. Each part is hashed first, so that they can't run together. */
export function fingerprint(parts: Iterable<string | Uint8Array>) {
  const whole = createHash("sha256");
  for (const part of parts) whole.update(createHash("sha256").update(part).digest());
  return whole.digest("hex").slice(0, 32);
}
