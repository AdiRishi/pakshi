import { authorError } from "@repo/module/site";

import type { Returned } from "./call.ts";

const mayHold =
  "An answer can hold texts, numbers, booleans, dates, lists, plain objects, Maps and Sets, or it can be one File.";

type Thing = Extract<Returned, object>;

const isThenable = (value: Thing) => "then" in value && typeof value.then === "function";
const isIterable = (value: Thing) => Symbol.iterator in value || Symbol.asyncIterator in value;

/** Made with `{}`, by `JSON.parse` or without a prototype, and nothing that gives its values one by one. */
function isPlain(value: Thing) {
  const prototype: object | null = Object.getPrototypeOf(value);
  const isOfNoClass = prototype === null || Object.getPrototypeOf(prototype) === null;
  return isOfNoClass && !isIterable(value) && !isThenable(value);
}

function answerError(place: string, value: Thing) {
  if (isThenable(value)) {
    const why = "is a promise. Await it, or make it a query of its own.";
    return authorError(`The answer ${why}`, new Error(`${place} ${why}`));
  }
  const kind =
    value instanceof ReadableStream || isIterable(value)
      ? "a stream or something else that gives its values one by one"
      : `an object of the class ${value.constructor.name}`;
  return authorError(mayHold, new Error(`${place} is ${kind}. ${mayHold}`));
}

/** What is inside of a value, by the way to it, or `undefined` if an answer can't hold the value. */
function partsOf(value: Thing): [string, Returned][] | undefined {
  if (value instanceof Date) return [];
  if (Array.isArray(value) || value instanceof Map || value instanceof Set)
    return [...value].map((item: Returned, place) => [`[${place}]`, item]);
  return isPlain(value)
    ? Object.entries(value).map(([name, item]) => [`.${name}`, item])
    : undefined;
}

/**
 * An answer goes to the browser as a whole. What comes later or reads itself while it is sent could still
 * break, and then nobody could take back what has been sent. So this lets through what is known to be
 * there, and names the place of everything else.
 */
export function checkAnswer(answer: Returned, path = "", seen = new Set<object>()) {
  const place = path ? `In the answer, ${path.replace(/^\./u, "")}` : "The answer";
  if (typeof answer === "function" || typeof answer === "symbol")
    throw authorError(mayHold, new Error(`${place} is a ${typeof answer}. ${mayHold}`));
  if (typeof answer !== "object" || answer === null || seen.has(answer)) return;
  if (!path && answer instanceof File) return;
  seen.add(answer);
  const parts = partsOf(answer);
  if (!parts) throw answerError(place, answer);
  for (const [step, inner] of parts) checkAnswer(inner, path + step, seen);
}
