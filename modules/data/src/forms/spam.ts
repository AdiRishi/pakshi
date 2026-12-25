import { formInputs } from "@repo/definition/wire";
import { Call, Limits, networkOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { FormText } from "./texts.ts";

/** Nobody reads and fills in a form in less. */
const leastMilliseconds = 2000;
const minutesOfDay = 24 * 60;

/** Another website can make a browser send a form, but it can't change where that comes from. */
const isFromElsewhere = ({ headers, url }: Request) => {
  const origin = headers.get("Origin");
  return origin !== null && origin !== "null" && origin !== new URL(url).origin;
};

/**
 * Milliseconds between opening the page and sending the form. A browser without JavaScript sends the
 * time at which the server made the page, and a program that skips the page has neither.
 */
function waited(form: FormData, now: number) {
  const measured = form.get(formInputs.waited);
  if (measured !== null) return Number(measured);
  const opened = Number(form.get(formInputs.opened) ?? NaN);
  return now - opened;
}

/**
 * Finds out whether a program sends this. It never pretends that something was sent, because a
 * person can be mistaken for a program too.
 */
export const findSpam = Effect.fnUntraced(function* (
  request: Request,
  form: FormData,
): Effect.fn.Return<FormText | null, never, Call> {
  if (isFromElsewhere(request)) return "elsewhere";
  // People don't see this input. A program fills in whatever it finds.
  if (form.get(formInputs.trap)) return "trap";
  const time = waited(form, yield* Clock.currentTimeMillis);
  return time >= leastMilliseconds ? null : "tooFast";
});

/** A whole school can be behind one address, so this only stops what no group of people does. */
export const mayStillSend = Effect.fnUntraced(function* (form: string) {
  const { visitor } = yield* Call;
  const network = networkOf(visitor?.address ?? null);
  return yield* (yield* Limits).take([
    { name: ["form", form, network], most: 20, minutes: 10 },
    { name: ["form", form, network, "day"], most: 200, minutes: minutesOfDay },
  ]);
});
