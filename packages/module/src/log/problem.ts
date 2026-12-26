import { isPlain, type Problem } from "./line.ts";

const mostCauses = 4;
const mostFrames = 8;

/** Its tag, or else its class. */
function nameOf(error: Error) {
  const name = "_tag" in error ? String(error._tag) : error.name;
  return isPlain(name) ? name : "Unknown";
}

/** What caused it. Effect calls it `reason` in some errors. */
const next = (error: Error) =>
  "reason" in error && error.reason instanceof Error ? error.reason : error.cause;

const frame = /^\s*at (?:[\w$.<>[\] -]+ \(.*:\d+:\d+\)|\S+:\d+:\d+)$/u;

function framesOf({ stack = "", message }: Error) {
  const from = stack.indexOf(message);
  return (
    stack
      // A message can have several lines, and one of them could look like a place.
      .slice(from < 0 ? 0 : from + message.length)
      .split("\n")
      .filter((line) => frame.test(line))
      .slice(0, mostFrames)
      .map((line) => line.trim().slice("at ".length))
  );
}

/** JavaScript can throw anything, and what it says may be what somebody typed. */
const nameOfValue = <Value>(value: Value) =>
  typeof value === "string"
    ? "A text was thrown"
    : typeof value === "object" && value !== null
      ? "An object was thrown"
      : "No error was thrown";

/** The kinds of an error and of what caused it. */
export function kindsOf<E>(error: E) {
  const kinds: string[] = [];
  for (let one: unknown = error; one instanceof Error && kinds.length < mostCauses; one = next(one))
    kinds.push(nameOf(one));
  return kinds;
}

/**
 * What can be told about an error to somebody who may not see the site's data. `placed` is the same
 * error with a better stack, if there is one.
 */
export function problemOf<E>(error: E, placed: E | Error = error): Problem {
  return {
    error: kindsOf(error).join(" < ") || nameOfValue(error),
    at: placed instanceof Error ? framesOf(placed) : [],
  };
}
