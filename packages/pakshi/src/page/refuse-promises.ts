import type { Returned } from "./call.ts";

const adviceFor = (path: string, what: string) =>
  `${path || "The answer"} is a ${what}. Await it, or make it a query of its own.`;

/**
 * An answer goes to the browser as a whole. What comes later could still break, and then nobody could
 * take back what has been sent. So a promise or a stream in it is a mistake, and this names its place.
 */
export function refusePromises(answer: Returned, path = "", seen = new Set<object>()) {
  if (typeof answer !== "object" || answer === null || seen.has(answer)) return;
  seen.add(answer);
  if ("then" in answer && typeof answer.then === "function")
    throw new Error(adviceFor(path, "promise"));
  if (answer instanceof ReadableStream) throw new Error(adviceFor(path, "stream"));
  if (answer instanceof Date || answer instanceof Blob || answer instanceof Response) return;
  const items: Iterable<readonly [string | number, Returned]> =
    answer instanceof Map || answer instanceof Set
      ? [...answer.values()].entries()
      : Object.entries(answer);
  const placeOf = (name: string | number) => {
    if (Array.isArray(answer)) return `${path}[${name}]`;
    return path ? `${path}.${name}` : String(name);
  };
  for (const [name, inner] of items) refusePromises(inner, placeOf(name), seen);
}
