import { requestHeaderName } from "@repo/definition/hosting";
import { type Facts, isPlain, problemOf, writeLine } from "@repo/module/log";

/** One request, one run of a handler or one workflow. */
export interface Work {
  readonly request: string;
  /** A developer sees the whole error on their own computer. Online, a line has no message. */
  readonly isOnline: boolean;
}

/** Cloudflare gives one to each visitor's request, and the Runtime passes its own on. */
export function requestIdOf({ headers }: Request) {
  const given = headers.get("Cf-Ray")?.split("-")[0] ?? headers.get(requestHeaderName);
  return given && isPlain(given) ? given : crypto.randomUUID();
}

/** `error` is what the site's own code threw, so its message can have anything in it. */
export function tellFailure(what: string, { request, isOnline }: Work, facts: Facts, error: Error) {
  if (isOnline) writeLine("error", { what, request, ...facts, ...problemOf(error) });
  else console.error(`${what}: ${Object.values(facts).join(", ")}`, error);
}

/** Answers a request and writes how it went. The address isn't in it, because it can be a private link. */
export async function tellRequest(
  { method, url }: Request,
  { request, isOnline }: Work,
  answer: () => Promise<Response>,
) {
  if (!isOnline) return answer();
  // The Runtime asks for a handler at this one.
  const door = new URL(url).pathname === "/pakshi/handle" ? "runtime" : "visitor";
  const began = Date.now();
  const response = await answer().catch((error: Error) => {
    writeLine("error", { what: "A request failed", request, door, method, ...problemOf(error) });
    throw error;
  });
  const [status, ms] = [response.status, Date.now() - began];
  writeLine("info", { what: "Request", request, door, method, status, ms });
  return response;
}
