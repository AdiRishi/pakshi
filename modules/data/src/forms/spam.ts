import { formInputs, leastTimeOpen } from "@repo/definition/wire";
import {
  Call,
  Limits,
  networkOf,
  Refusal,
  recordVerification,
  verifySubmission,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { DataInput } from "../contract/index.ts";
import { forVisitors } from "../texts/index.ts";

const minutesOfDay = 24 * 60;

/** Another website can make a browser send a form, but it can't change where that comes from. */
const isFromElsewhere = ({ headers, url }: Request) => {
  const origin = headers.get("Origin");
  return origin !== null && origin !== "null" && origin !== new URL(url).origin;
};

/** What a page adds to a form, to tell a person from a program. */
interface Signs {
  /** Whether something is in the input that people don't see. A program fills in whatever it finds. */
  readonly isTrapped: boolean;
  /** Milliseconds that the page was open. Only a browser with JavaScript says it. */
  readonly waited: number | null;
  /** When the server made the page, for a browser without JavaScript. */
  readonly opened: number | null;
}

const numberIn = (form: FormData, name: string) => {
  const written = form.get(name);
  return written === null ? null : Number(written);
};
const signsIn = (form: FormData): Signs => ({
  isTrapped: Boolean(form.get(formInputs.trap)),
  waited: numberIn(form, formInputs.waited),
  opened: numberIn(form, formInputs.opened),
});

/** A program that skips the page knows neither time. */
const judge = ({ isTrapped, waited, opened }: Signs, now: number) => {
  if (isTrapped) return "trap";
  const time = waited ?? (opened === null ? 0 : now - opened);
  return time >= leastTimeOpen ? null : "tooFast";
};

/**
 * Finds out whether a program sends this. It never pretends that something was sent, because a
 * person can be mistaken for a program too.
 */
export const findSpam = Effect.fnUntraced(function* (
  request: Request,
  form: FormData,
  protectedForm = false,
): Effect.fn.Return<"elsewhere" | "trap" | "tooFast" | null, never, Call> {
  if (isFromElsewhere(request)) return "elsewhere";
  if (protectedForm) return signsIn(form).isTrapped ? "trap" : null;
  return judge(signsIn(form), yield* Clock.currentTimeMillis);
});

/** A whole school can be behind one address, so this only stops what no group of people does. */
export const mayStillSend = Effect.fnUntraced(function* (form: string, inTenMinutes = 20) {
  const { visitor } = yield* Call;
  const network = networkOf(visitor?.address ?? null);
  return yield* (yield* Limits).take([
    { name: ["form", form, network], most: inTenMinutes, minutes: 10 },
    { name: ["form", form, network, "day"], most: inTenMinutes * 10, minutes: minutesOfDay },
  ]);
});

/** A class signs in at once, and people press twice, so an action may be used more often than a form. */
const mostOfAction = 60;

/** The same for a form of the site that runs an action. TanStack Start knows where it comes from. */
export const checkSender = Effect.fn("forms.check_sender")(function* ({
  action,
  turnstile,
  ...signs
}: DataInput<"forms.check_sender">) {
  const reason =
    turnstile && !signs.isTrapped ? null : judge(signs, yield* Clock.currentTimeMillis);
  if (reason)
    return yield* new Refusal({
      code: "invalid",
      message: "This looks as if a program had filled in the form.",
      says: forVisitors.said(`form.${reason}`),
    });
  if (yield* mayStillSend(action, mostOfAction)) {
    if (turnstile)
      yield* verifySubmission("action", {
        hostname: new URL(turnstile.origin).hostname,
        action,
        token: turnstile.token,
      });
    return null;
  }
  if (turnstile) yield* recordVerification("action", "limited");
  return yield* new Refusal({
    code: "too_many",
    message: "This form was sent too often from one network.",
    says: forVisitors.said("form.tooOften"),
  });
});
