import { sha256 } from "@repo/definition/values";
import * as Effect from "effect/Effect";

/** One SHA-256 for all parts together, in hexadecimal digits. */
export const hash = (...parts: readonly string[]) =>
  Effect.promise(() => sha256(JSON.stringify(parts)));
