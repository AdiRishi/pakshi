import { requestHeaderName } from "@repo/definition/hosting";
import { type Facts, isPlain, problemOf, writeLine } from "@repo/module/log";

import { currentWork } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";

/** One request, one run of a handler or one workflow. */
export interface Work {
  readonly request: string;
  /** A developer sees the whole error on their own computer. Online, there is a line for it. */
  readonly isOnline: boolean;
}

/** Cloudflare gives one to each visitor's request, and the Runtime passes its own on. */
export function requestIdOf({ headers }: Request) {
  const given = headers.get("Cf-Ray")?.split("-")[0] ?? headers.get(requestHeaderName);
  return given && isPlain(given) ? given : crypto.randomUUID();
}

/**
 * Errors that say what somebody typed or saved: Pakshi's own, those of JSON and those of the usual
 * schemas. `SyntaxError` is what `JSON.parse` throws, with a piece of the text.
 */
const saysValues = new Set([
  "Refusal",
  "RuntimeFailed",
  "AmountError",
  "SyntaxError",
  "SchemaError",
  "ZodError",
  "$ZodError",
  "ValiError",
]);
const ofDatabase = /\b(?:D1|SQLITE)_[A-Z]/u;
const longest = 1000;

/** The message of an error that the site's own code threw. Its author has to find the mistake. */
const ownMessage = ({ name, message }: Error) =>
  saysValues.has(name) || ofDatabase.test(message) ? undefined : message.slice(0, longest);

/** Writes what went wrong in the site's own code. */
export function tellFailure(what: string, { request, isOnline }: Work, facts: Facts, error: Error) {
  if (!isOnline) return console.error(`${what}: ${Object.values(facts).join(", ")}`, error);
  const code = isRefusal(error) ? { code: error.code } : {};
  writeLine("error", { what, request, ...facts, ...code, ...problemOf(error) }, ownMessage(error));
}

let isCatching = false;
/** What TanStack writes before an error of a page. It writes one of a loader without a word. */
const beforeOne = new Set(["Render to string error:", "Error processing appStream:"]);

/**
 * TanStack catches what a page, a loader or a server function throws, and writes the whole error to
 * the console. Online, this makes a line of it. Whatever else the site writes stays as it is.
 */
export function catchPageErrors() {
  if (isCatching) return;
  isCatching = true;
  const { error: write } = console;
  console.error = (...all: readonly unknown[]) => {
    const [first, second] = all;
    const thrown = all.length === 1 ? first : beforeOne.has(String(first)) ? second : undefined;
    const work = currentWork();
    if (work?.isOnline && thrown instanceof Error) tellFailure("A page failed", work, {}, thrown);
    else write.apply(console, [...all]);
  };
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
  const response = await answer().catch((error: Error) => {
    tellFailure("A request failed", work, { door, method }, error);
    throw error;
  });
  const [status, ms] = [response.status, Date.now() - began];
  writeLine("info", { what: "Request", request: work.request, door, method, status, ms });
  return response;
}
