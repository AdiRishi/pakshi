import { type Facts, kindsOf, problemOf, writeLine } from "@repo/module/log";

import { currentWork } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";

/** One request, one run of a handler or one workflow. */
export interface Work {
  readonly request: string;
  /** A developer sees the whole error on their own computer. Online, there is a line for it. */
  readonly isOnline: boolean;
  /** Some line says already why it failed. */
  hasFailed: boolean;
}
export const beginWork = (request: string, isOnline: boolean): Work => ({
  request,
  isOnline,
  hasFailed: false,
});

/**
 * Errors that say what somebody typed or saved: Pakshi's own, those of the usual schemas, and two of
 * JavaScript. `JSON.parse` throws a `SyntaxError` with a piece of the text, and `Intl` a `RangeError`
 * with the currency or the time zone that it got.
 */
const saysValues = new Set([
  "Refusal",
  "RuntimeFailed",
  "AmountError",
  "RangeError",
  "SyntaxError",
  "SchemaError",
  "ZodError",
  "$ZodError",
  "ValiError",
]);
const ofDatabase = /\b(?:D1|SQLITE)_[A-Z]/u;
/** TanStack throws what a schema found as an error of its own, with the values in it. */
const isJson = /^\s*[[{]/u;
const longest = 1000;

/** The message of an error that the site's own code threw. Its author has to find the mistake. */
function ownMessage(error: Error) {
  const { message } = error;
  // Whoever wraps an error often repeats what it says.
  const isOwn = !kindsOf(error).some((kind) => saysValues.has(kind));
  return isOwn && !ofDatabase.test(message) && !isJson.test(message)
    ? message.slice(0, longest)
    : undefined;
}

/** What there is a line for. An error passes through several hands on its way out of a page. */
const told = new WeakSet<Error>();

/** Writes what went wrong in the site's own code. It says each error once. */
export function tellFailure<Thrown>(
  what: string,
  work: Work,
  facts: Facts,
  thrown: Thrown,
  level: "warn" | "error" = "error",
) {
  if (!work.isOnline) return console[level](`${what}: ${Object.values(facts).join(", ")}`, thrown);
  const isError = thrown instanceof Error;
  if (isError && told.has(thrown)) return;
  // A loader can fail later because of what was only worth a warning.
  if (level === "error") {
    work.hasFailed = true;
    if (isError) told.add(thrown);
  }
  const code = isRefusal(thrown) ? { code: thrown.code } : {};
  const message = isError ? ownMessage(thrown) : undefined;
  writeLine(
    level,
    { what, request: work.request, ...facts, ...code, ...problemOf(thrown) },
    message,
  );
}

let isCatching = false;
/**
 * What renders a page catches each error, and writes all of it to the console with what the visitor
 * typed. Online, this makes a line of it. What the site writes itself stays as it is, unless there is
 * an error in it.
 */
export function catchPageErrors() {
  if (isCatching) return;
  isCatching = true;
  for (const level of ["error", "warn"] as const) {
    const write = console[level].bind(console);
    console[level] = (...all: readonly unknown[]) => {
      const thrown = all.find((one) => one instanceof Error);
      const work = currentWork();
      if (work?.isOnline && thrown) tellFailure("A page failed", work, {}, thrown, level);
      else write(...all);
    };
  }
}

/** Answers a request and writes how it went. The address isn't in it, because it can be a private link. */
export async function tellRequest(
  { method, url }: Request,
  work: Work,
  answer: () => Promise<Response>,
) {
  if (!work.isOnline) return answer();
  // The Runtime asks for a handler at this one.
  const door = new URL(url).pathname === "/pakshi/handle" ? "runtime" : "visitor";
  const began = Date.now();
  // If this threw it on, Cloudflare would keep the whole message.
  const response = await answer().catch(<Thrown>(thrown: Thrown) => {
    tellFailure("A request failed", work, { door, method }, thrown);
    return new Response(`Something went wrong here. It has the ID ${work.request}.`, {
      status: 500,
    });
  });
  const [status, ms] = [response.status, Date.now() - began];
  // A page can answer like this and tell nobody why.
  const level = status >= 500 && !work.hasFailed ? "error" : "info";
  writeLine(level, { what: "Request", request: work.request, door, method, status, ms });
  return response;
}
