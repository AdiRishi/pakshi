import { problemOf, writeLine } from "@repo/module/log";

/** For a failure outside Effect that belongs to no request. */
export const logFailure = <E>(level: "warn" | "error", what: string, error: E) =>
  writeLine(level, { what, request: null, ...problemOf(error) });

/** A failed measurement must not stop the work that it counts. */
export function recordOrLog(what: string, record: () => void) {
  try {
    record();
  } catch (error) {
    logFailure("warn", what, error);
  }
}
