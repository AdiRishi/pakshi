import type { SiteDefinition } from "@repo/definition";
import { type Facts, keepSummary, kindsOf, problemOf, writeLine } from "@repo/module/log";

import { currentWork } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";
import { leadsOn } from "./leads-on.ts";
import { offlineFor } from "./page.ts";

/** One request, one run of a handler or one workflow. */
export interface Work {
  readonly request: string;
  /** A developer sees the whole error on their own computer. Online, there is a line for it. */
  readonly isOnline: boolean;
  /** Some line says already why it failed. */
  hasFailed: boolean;
  /** What there is a line for. An error passes through several hands on its way out of a page. */
  readonly told: Set<unknown>;
  /** While it is being answered, what was thrown where nobody waited. Somebody may do so yet. */
  waiting: Map<unknown, unknown> | null;
}
export const beginWork = (request: string, isOnline: boolean): Work => ({
  request,
  isOnline,
  hasFailed: false,
  told: new Set(),
  waiting: null,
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
  "UnknownName",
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

/** Writes what went wrong in the site's own code. It says each error once for a request. */
export function tellFailure<Thrown>(
  what: string,
  work: Work,
  facts: Facts,
  thrown: Thrown,
  level: "warn" | "error" = "error",
) {
  if (!work.isOnline) return console[level](`${what}: ${Object.values(facts).join(", ")}`, thrown);
  if (work.told.has(thrown)) return;
  // A loader can fail later because of what was only worth a warning.
  if (level === "error") {
    work.hasFailed = true;
    work.told.add(thrown);
  }
  const code = isRefusal(thrown) ? { code: thrown.code } : {};
  const message = thrown instanceof Error ? ownMessage(thrown) : undefined;
  writeLine(
    level,
    { what, request: work.request, ...facts, ...code, ...problemOf(thrown) },
    message,
  );
}

let isCatching = false;
/** How TanStack begins, and what somebody threw comes next, also if it is only a text. */
const ofTanStack =
  /^(?:Error (?:in|processing|disposing)|Render to string error|Serialization error|SSR|Hydration)\b.*:$/u;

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
      const isTheirs = all.length > 1 && ofTanStack.test(String(all[0]));
      const thrown = isTheirs ? all[1] : all.find((one) => one instanceof Error);
      const work = currentWork();
      if (work?.isOnline && (isTheirs || thrown !== undefined))
        tellFailure("A page failed", work, {}, thrown, level);
      else write(...all);
    };
  }
  // Only Cloudflare's runtime has these events, and a site's tests can also run in Node.
  if ("addEventListener" in globalThis) catchForgotten();
}

/** Two calls at once can both lead somebody to the sign-in, and only one of them is waited for. */
function tellForgotten<Thrown>(work: Work, facts: Facts, thrown: Thrown) {
  if (leadsOn(thrown)) return;
  const level = isRefusal(thrown) ? "warn" : "error";
  tellFailure("Something failed that nobody waited for", work, facts, thrown, level);
}

/** A promise without `await`. The runtime tells of it at once, and again if somebody waits after all. */
function catchForgotten() {
  globalThis.addEventListener("unhandledrejection", ({ promise, reason }) => {
    const work = currentWork();
    if (!work?.isOnline) return;
    if (work.waiting) work.waiting.set(promise, reason);
    else tellForgotten(work, {}, reason);
  });
  globalThis.addEventListener("rejectionhandled", ({ promise }) => {
    currentWork()?.waiting?.delete(promise);
  });
}

/** Answers a request and writes how it went. The address isn't in it, because it can be a private link. */
export async function tellRequest(
  request: Request,
  site: SiteDefinition,
  work: Work,
  answer: () => Promise<Response>,
) {
  if (!work.isOnline) return answer();
  const { method, url } = request;
  // The Runtime asks for a handler at this one.
  const door = new URL(url).pathname === "/pakshi/handle" ? "runtime" : "visitor";
  const began = Date.now();
  const waiting = new Map<unknown, unknown>();
  work.waiting = waiting;
  // If this threw it on, Cloudflare would keep the whole message.
  const response = await answer().catch(<Thrown>(thrown: Thrown) => {
    tellFailure("A request failed", work, { door, method }, thrown);
    return new Response(offlineFor(request, site)("pageFailed", { id: work.request }), {
      status: 500,
    });
  });
  work.waiting = null;
  for (const thrown of waiting.values()) tellForgotten(work, { door, method }, thrown);
  const [status, ms] = [response.status, Date.now() - began];
  // A page can answer like this and tell nobody why. Whoever says when to come back is only closed,
  // as Pakshi is while the records are being restored.
  const isClosed = status === 503 && response.headers.has("Retry-After");
  const level = status >= 500 && !isClosed && !work.hasFailed ? "error" : "info";
  if (keepSummary(work, { status }))
    writeLine(level, { what: "Request", request: work.request, door, method, status, ms });
  return response;
}
