import type { SiteDefinition } from "@repo/definition";
import { type Facts, keepSummary, problemOf, writeLine } from "@repo/module/log";

import { currentWork } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";
import { leadsOn } from "./leads-on.ts";
import { offlineFor } from "./page.ts";

/** One request, one run of a handler or one workflow. */
export interface Work {
  readonly request: string;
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

// A site can change an error's message before rethrowing it. Only the original advice is for the log.
const advice = new WeakMap<Error, string>();

/** Keep submitted values and paths in the exception only. The advice must be safe for operators. */
export function authorError(guidance: string, detail = guidance) {
  const error = new Error(detail);
  advice.set(error, guidance);
  return error;
}

/** Writes what went wrong in the site's own code. It says each error once for a request. */
export function tellFailure<Thrown>(
  what: string,
  work: Work,
  facts: Facts,
  thrown: Thrown,
  level: "warn" | "error" = "error",
) {
  if (work.told.has(thrown)) return;
  // A loader can fail later because of what was only worth a warning.
  if (level === "error") {
    work.hasFailed = true;
    work.told.add(thrown);
  }
  const code = isRefusal(thrown) ? { code: thrown.code } : {};
  writeLine(
    level,
    { what, request: work.request, ...facts, ...code, ...problemOf(thrown) },
    thrown instanceof Error ? advice.get(thrown) : undefined,
  );
}

let isCatching = false;
/** How TanStack begins, and what somebody threw comes next, also if it is only a text. */
const ofTanStack =
  /^(?:Error (?:in|processing|disposing)|Render to string error|Serialization error|SSR|Hydration)\b.*:$/u;

/**
 * A renderer can print an error with everything the visitor typed. Keep the location and error
 * types. Locally, leave the developer's own console calls alone.
 */
export function catchPageErrors() {
  if (isCatching) return;
  isCatching = true;
  for (const level of ["error", "warn"] as const) {
    const write = console[level].bind(console);
    console[level] = (...all: readonly unknown[]) => {
      const isTheirs = all.length > 1 && typeof all[0] === "string" && ofTanStack.test(all[0]);
      const thrown = isTheirs ? all[1] : all.find((one) => one instanceof Error);
      const work = currentWork();
      if (work && (isTheirs || (work.isOnline && thrown !== undefined)))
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
