import type { Fields } from "@repo/definition";
import type { Value, ValueObject } from "@repo/module/site";
import { isNotFound, isRedirect, type NotFoundError } from "@tanstack/react-router";

import { currentContext, type Context } from "../calling/context.ts";
import { isPakshisRedirect, previewRedirect } from "../calling/redirect.ts";
import { signInPath } from "../features/accounts.ts";
import { isRefusal } from "../refusal.ts";
import { tellFailure } from "../worker/log.ts";
import { about, fieldsOfInput, type Served, type Returned, type Run } from "./call.ts";
import { checkAnswer } from "./check-answer.ts";
import { addressIn } from "./go.ts";
import type { FieldsOf, Passed, WrittenInput } from "./input.ts";
import { isObject } from "./loosen.ts";
import { parts, unpack } from "./pack.ts";
import { readForm } from "./read-form.ts";
import { readInput } from "./read-input.ts";
import { sendFile } from "./send-file.ts";
import { failed, refusedByPakshi, refusedBySite, Stopped, type NotDone } from "./stopped.ts";
import type {
  Action,
  ActionOptions,
  Answer,
  Answered,
  Awaitable,
  Go,
  Refuse,
  WrittenRefusals,
} from "./types.ts";
import { whoIsHere } from "./who-is-here.ts";

interface Written {
  readonly input?: WrittenInput;
  readonly signedIn?: boolean;
  readonly refusals?: WrittenRefusals;
  readonly limit?: { readonly times: number; readonly per: "minute" | "hour" | "day" };
  readonly run: Run;
}

/** What a browser gets. */
export interface Sent {
  readonly answer: Answer<Returned, string>;
  /** Where to sign in before the action is done, with what was typed. Nothing has run yet. */
  readonly signInAt?: string;
}

const refuse = (code: string, fields?: { readonly [name: string]: string }) => {
  throw new Stopped(code, fields);
};

/** All files of one call that wait in the browser while somebody signs in. */
const mostBytesThatWait = 10 * 1024 * 1024;

/**
 * Whether what was typed can wait in the browser. Not a private value, not much, and not where a session
 * has ended: then somebody else may have typed it than who signs in next.
 */
function canWait({ visitor }: Context, fields: Fields, values: ValueObject) {
  if (visitor?.session) return false;
  const bytes = Object.values(values).map((value) => (value instanceof File ? value.size : 0));
  return (
    !hasPrivate(fields, values) && bytes.reduce((sum, one) => sum + one, 0) <= mostBytesThatWait
  );
}

/** Whether somebody filled in a private field, also inside of a group or a list. */
const hasPrivate = (fields: Fields, values: ValueObject): boolean =>
  Object.entries(fields).some(([name, field]) => {
    const value = values[name];
    if (value === null || value === undefined) return false;
    if ("private" in field && field.private) return true;
    if (field.kind !== "group" && field.kind !== "list") return false;
    const items: readonly Value[] = Array.isArray(value) ? value : [value];
    return items.some((item) => isObject(item) && hasPrivate(field.fields, item));
  });

/**
 * What a page does. Export it from a file in `src` that has only queries and actions, and give it to
 * `useAction` or `<ActionForm>`. It runs on the server. Write what should happen. A refusal on the
 * way, such as a full class, stops it and comes back to the page as the answer. What `run` saved
 * before that stays: check first, and put writes that belong together into one `site.batch`. Anybody
 * can call it with any input, also without your page, so for `src/handlers` write a plain function.
 *
 * ```ts
 * export const book = action({
 *   signedIn: true,
 *   input: { classId: field.text() },
 *   refusals: { too_late: "Booking closes the day before the class." },
 *   run: async ({ input, refuse }) => {
 *     const found = await site.data.classes.get({ id: input.classId });
 *     if (!found) return refuse("not_found");
 *     if (found.day <= site.today()) return refuse("too_late");
 *     await site.data.bookings.mine.create({ classId: found.id });
 *     return go("/bookings");
 *   },
 * });
 * ```
 */
export function action<
  const I extends WrittenInput = {},
  R = void,
  const X extends WrittenRefusals = {},
  const G extends boolean = false,
>(
  options:
    | ((call: { readonly refuse: Refuse<{}> }) => Awaitable<R | NotFoundError>)
    | ActionOptions<I, R, X, G>,
): Action<Passed<FieldsOf<I>>, Answered<Exclude<Awaited<R>, Go>>, keyof X & string>;
export function action(written: Written | Run) {
  const options = written instanceof Function ? { run: written } : written;
  const { input, signedIn = false, refusals = {}, limit, run }: Written = options;
  const fields = fieldsOfInput(input);

  async function perform(context: Context, given: ValueObject): Promise<Sent> {
    if (context.onlyLooks) throw previewRedirect(context);
    const notDone = async (stopped: Promise<NotDone>) => ({ answer: await stopped });
    try {
      const values = await readInput(context, fields, given);
      const account = signedIn ? await whoIsHere(context) : undefined;
      if (account === null) {
        const sent = await notDone(refusedBySite(context, new Stopped("sign_in"), {}));
        const signInAt = signInPath(context.site.definition);
        return { ...sent, ...(canWait(context, fields, values) && { signInAt }) };
      }
      if (limit) {
        const { file, name } = known;
        if (name === undefined) throw new Error("limit needs pakshi() among the plugins of Vite.");
        await context.site.ask("limits.take", { name: `${file} ${name}`, for: null, ...limit });
      }
      // SAFETY: The input was read by the fields that the type of `run` comes from.
      const value = await run({ input: values, account, refuse } as never);
      if (isNotFound(value)) throw value;
      if (isRedirect(value)) throw value;
      const goTo = addressIn(value, context.origin);
      if (goTo !== null) return { answer: { ok: true, value: undefined, go: goTo } };
      checkAnswer(value);
      return { answer: { ok: true, value, go: null } };
    } catch (error) {
      if (isNotFound(error))
        return notDone(refusedBySite(context, new Stopped("not_found"), refusals));
      if (error instanceof Stopped) return notDone(refusedBySite(context, error, refusals));
      if (isRefusal(error)) return notDone(refusedByPakshi(context, error, Object.keys(fields)));
      if (isRedirect(error) && !isPakshisRedirect(error))
        throw new Error('In an action, write return go("/thanks") in place of redirect().');
      throw error;
    }
  }

  /** Nobody outside of the server reads what broke. The visitor gets the number of its line in the log. */
  const performSafely = (context: Context, given: ValueObject) =>
    perform(context, given).catch(async <Thrown>(error: Thrown) => {
      if (isRedirect(error)) throw error;
      const facts = known.name === undefined ? {} : { handler: `action:${known.name}` };
      tellFailure("An action failed", context.work, facts, error);
      return { answer: await failed(context) };
    });

  const known: Served = {
    kind: "action",
    async serve(data) {
      const context = currentContext();
      const packed = data instanceof FormData ? data.get(parts.input) : null;
      const given =
        data instanceof FormData
          ? typeof packed === "string"
            ? unpack(packed, data)
            : readForm(data, fields)
          : (data ?? {});
      const sent: Sent = await performSafely(context, given);
      const { answer } = sent;
      return answer.ok && answer.value instanceof File ? sendFile(answer.value) : sent;
    },
  };
  const act = async (given: ValueObject = {}) => {
    const context = currentContext();
    // A test and a developer read the error itself.
    const sent = await (context.work.isOnline ? performSafely : perform)(context, given);
    return sent.answer;
  };
  // SAFETY: The first signature says what a page passes and gets, and the input is checked above.
  return Object.assign(act, { [about]: known }) as never;
}
