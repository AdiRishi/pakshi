import { createHash } from "node:crypto";

import type { Fields } from "@repo/definition";
import { chooseLanguage, offline } from "@repo/definition/texts";
import {
  challengeToken,
  emailAction,
  isOnlyKept,
  isSentAfterwards,
  markOf,
} from "@repo/definition/wire";
import { authorError, type Value, type ValueObject } from "@repo/module/site";
import { isNotFound, isRedirect, type NotFoundError } from "@tanstack/react-router";

import { currentContext, type Context, originOf, runAs } from "../calling/context.ts";
import { isPakshisRedirect, previewRedirect } from "../calling/redirect.ts";
import { signInPath } from "../features/accounts.ts";
import { isRefusal } from "../refusal.ts";
import { tellFailure } from "../worker/log.ts";
import {
  about,
  type ActionDescription,
  inputsOfAction,
  pageInput,
  type PageArgument,
  type Returned,
  type ServedWithInputs,
} from "./call.ts";
import { checkAnswer } from "./check-answer.ts";
import { checkSender } from "./check-sender.ts";
import { addressIn } from "./go.ts";
import type { FieldsOf, Passed, WrittenInput } from "./input.ts";
import { isObject } from "./loosen.ts";
import { goesOnFor, parts } from "./pack.ts";
import { inputIn, unreadIn } from "./read-form.ts";
import { sendFile } from "./send-file.ts";
import { failed, refusedByPakshi, refusedBySite, Stopped, wordsFor } from "./stopped.ts";
import { openInputs, typedIn } from "./typed.ts";
import type {
  Action,
  ActionOptions,
  Answered,
  Awaitable,
  DataAnswer,
  PageFunction,
  Redirect,
  Refuse,
  Refused,
  WrittenRefusals,
} from "./types.ts";
import { isGuest, whoIsHere } from "./who-is-here.ts";

type Written<I, R> = ActionOptions<I, R, WrittenRefusals, boolean>;

/** Whether what waited for a sign-in goes on. Otherwise the visitor reads why, and presses the button. */
export interface ComeBack {
  readonly goesOn: boolean;
  readonly message: string;
}

/** What a browser gets. */
export interface Sent<R = Returned> {
  readonly answer: DataAnswer<R> | Redirect | Refused<string>;
  /** The page shows nothing of it, so it needs no new data. */
  readonly keepsPage?: boolean;
  /** Where to sign in first. Nothing has run yet. */
  readonly signIn?: {
    readonly at: string;
    /** Whether the values meet the privacy and size limits for browser storage. */
    readonly waits: boolean;
    /** Only these inputs can be restored. */
    readonly inputs: readonly string[];
    /** See `goesOnFor`. */
    readonly goesOnFor: string;
  };
}

const refuse: Refuse<{ readonly [code: string]: string }> = (code, why) => {
  throw new Stopped(code, why);
};

/** All files of one call that wait in the browser while somebody signs in. */
const mostBytesThatWait = 10 * 1024 * 1024;
const secondsToSignIn = 15 * 60;

/**
 * Whoever fills in a form while nobody is signed in may be a guest of the one who signs in here next. Only
 * if a session has just ended on this page, it is known whose words these are.
 */
function goesOnAfter({ visitor, lastAccount }: Context) {
  if (visitor?.session) return lastAccount ?? goesOnFor.nobody;
  return lastAccount === null ? goesOnFor.anybody : goesOnFor.nobody;
}

/** Whether what was typed can wait in the browser. Not a private value, and not much. */
function canWait(fields: Fields, values: ValueObject) {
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
 *     await site.data.bookings.create({ classId: found.id });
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
  Keys extends string = string,
>(
  options:
    | ((call: { readonly refuse: Refuse<{}> }) => Awaitable<R | NotFoundError>)
    | ActionOptions<I, R, X, G, Keys>,
): Action<Passed<FieldsOf<I>>, Answered<Awaited<R>>, keyof X & string>;
export function action<I extends WrittenInput, R extends Returned>(
  written: Written<I, R> | Written<I, R>["run"],
): PageFunction<"action", PageArgument<I>, Sent<R>["answer"]> {
  const options: Written<I, R> = written instanceof Function ? { run: written } : written;
  const { input, signedIn = false, refusals = {}, limit, refresh = true, run } = options;
  const { fields, read: readInput } = pageInput(input);
  const inputs = inputsOfAction(fields, signedIn);
  const restored = openInputs(fields);
  const hasPrivateOrFile = Object.entries(inputs).some(
    ([name, { type }]) => type === "file" || !restored.includes(name),
  );

  function challenge(context: Context) {
    if (options.turnstile === "email")
      return context.site.definition.turnstile ? emailAction : undefined;
    if (!options.turnstile) return undefined;
    if (!known.file || !known.name)
      throw authorError("Export the protected action from a file registered with pakshi().");
    return createHash("sha256")
      .update(JSON.stringify([known.file, known.name]))
      .digest("hex")
      .slice(0, 32);
  }

  function describeForm(): ActionDescription {
    const context = currentContext();
    const turnstile = challenge(context);
    if (!signedIn || !isGuest(context))
      return {
        inputs,
        ...(turnstile && {
          turnstile,
          scriptsRequired: offline.in(chooseLanguage(context.reads, context.site.definition))(
            "scriptsRequired",
          ),
        }),
      };
    const { definition } = context.site;
    const first = offline.in(chooseLanguage(context.reads, definition))("signInFirst");
    return { inputs, signIn: { at: signInPath(definition), first, hasPrivateOrFile } };
  }

  async function perform(
    context: Context,
    given: ValueObject,
    form: FormData | null = null,
  ): Promise<Sent<R>> {
    if (context.onlyLooks) throw previewRedirect(context);
    // Until `run` begins, nothing has changed that the page could show.
    let keepsPage = true;
    const notDone = async (stopped: Promise<Refused<string>>) => ({
      answer: await stopped,
      ...(keepsPage && { keepsPage }),
    });
    try {
      const proof = challenge(context);
      if (form && !proof)
        await checkSender(context, { action: `${known.file} ${known.name}`, form, inputs });
      const values = await readInput(context, given);
      const account = signedIn ? await whoIsHere(context) : undefined;
      if (account === null) {
        const sent = await notDone(refusedBySite(context, new Stopped("sign_in"), {}));
        const forWhom = goesOnAfter(context);
        const waits = canWait(fields, values);
        if (waits && form && !context.posted && !form.has(parts.input)) {
          const words = wordsFor(context, "sign_in", refusals) ?? "";
          const goesOn = forWhom !== goesOnFor.nobody;
          context.newCookies.push({
            kept: "waiting",
            value: encodeURIComponent(goesOn ? isSentAfterwards + words : isOnlyKept),
            seconds: secondsToSignIn,
          });
        }
        const at = signInPath(context.site.definition);
        return { ...sent, signIn: { at, waits, inputs: restored, goesOnFor: forWhom } };
      }
      if (limit) {
        const { file, name } = known;
        if (name === undefined)
          throw authorError("limit needs pakshi() among the plugins of Vite.");
        await context.site.ask("limits.take", { name: `${file} ${name}`, for: null, ...limit });
      }
      if (proof && proof !== emailAction)
        await checkSender(context, {
          action: proof,
          inputs: "turnstile",
          form: form ?? new FormData(),
        });
      keepsPage = !refresh;
      const value = await runAs(
        "action",
        () => run({ input: values, account, refuse }),
        [],
        proof === emailAction ? challengeToken(form) : undefined,
      );
      if (isNotFound(value)) throw value;
      if (isRedirect(value)) throw value;
      const goTo = addressIn(value, originOf(context));
      if (goTo === null) checkAnswer(value);
      const answer: Sent<R>["answer"] =
        goTo === null ? { ok: true, value, go: null } : { ok: true, value: undefined, go: goTo };
      return { answer, ...(keepsPage && { keepsPage }) };
    } catch (error) {
      if (isNotFound(error))
        return notDone(refusedBySite(context, new Stopped("not_found"), refusals));
      if (error instanceof Stopped) return notDone(refusedBySite(context, error, refusals));
      if (isRefusal(error))
        return notDone(refusedByPakshi(context, error, refusals, Object.keys(fields)));
      if (isRedirect(error) && !isPakshisRedirect(error))
        throw authorError('In an action, write return go("/thanks") in place of redirect().');
      throw error;
    }
  }

  /** Nobody outside of the server reads what broke. The visitor gets the number of its line in the log. */
  const performSafely = (context: Context, given: ValueObject, form: FormData | null = null) =>
    perform(context, given, form).catch(async <Thrown>(error: Thrown) => {
      if (isRedirect(error)) throw error;
      const facts = known.name === undefined ? {} : { handler: `action:${known.name}` };
      tellFailure("An action failed", context.work, facts, error);
      return { answer: await failed(context) };
    });

  async function comeBack(context: Context, forWhom: string): Promise<ComeBack> {
    const account = await whoIsHere(context);
    const isTheirs =
      account !== null && (forWhom === goesOnFor.anybody || forWhom === (await markOf(account.id)));
    if (isTheirs) return { goesOn: true, message: "" };
    const why = forWhom === goesOnFor.tooLate ? "waited_too_long" : "check_again";
    const stopped = new Stopped(account === null ? "sign_in" : why);
    const { message } = await refusedBySite(context, stopped, {});
    return { goesOn: false, message };
  }

  const known: ServedWithInputs = {
    kind: "action",
    describeForm,
    async serve(data) {
      if (data instanceof FormData && data.has(parts.describe)) return describeForm();
      const context = currentContext();
      const forWhom = data instanceof FormData ? data.get(parts.comeBack) : null;
      if (typeof forWhom === "string") return comeBack(context, forWhom);
      const given = data instanceof FormData ? inputIn(data, fields, context.reads) : (data ?? {});
      const lost = data instanceof FormData ? unreadIn(data, fields) : [];
      if (lost.length && !context.work.isOnline)
        console.warn(
          `What a visitor writes in ${lost.join(" and ")} is lost, because the input of ${known.name ?? "the action"} has no such field.`,
        );
      const form = data instanceof FormData ? data : null;
      const sent: Sent = await performSafely(context, given, form);
      const { answer } = sent;
      if (context.posted && data instanceof FormData) {
        context.posted.sent = sent;
        context.posted.typed = typedIn(data, restored);
      }
      return answer.ok && answer.value instanceof File ? sendFile(answer.value) : sent;
    },
  };
  const act = async (given: ValueObject = {}) => {
    const context = currentContext();
    // A test and a developer read the error itself.
    const sent = await (context.work.isOnline ? performSafely : perform)(context, given);
    return sent.answer;
  };
  return Object.assign(act, { [about]: known });
}
