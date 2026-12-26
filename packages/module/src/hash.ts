import { createHash } from "node:crypto";

import * as Effect from "effect/Effect";

/**
 * One SHA-256 for all parts together, in hexadecimal digits. It is made at once, so an operation can
 * use it inside its transaction.
 */
export const hash = (...parts: readonly string[]) =>
  Effect.sync(() => createHash("sha256").update(JSON.stringify(parts)).digest("hex"));
