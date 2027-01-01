import type { ValueObject } from "@repo/module/site";
import { useHydrated, useRouter } from "@tanstack/react-router";
import {
  Fragment,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
} from "react";

import { addressOfPage, openForm } from "#form-page";

import { holdsText } from "../page/holds-text.ts";
import type { FormAnswer } from "../page/in-browser.ts";
import { formMissing, signInTab } from "../page/offline.ts";
import { actionParameter, formPage, hiddenText, parts as inputs } from "../page/pack.ts";
import { addProof } from "../page/turnstile.ts";
import type { Action } from "../page/types.ts";
import { takeBack } from "../page/waiting.ts";
import { type Filled, filledWith, formOf, putFiles, watchDraft } from "./filled.ts";
import { type AnyFormParts, type FormChildren, partsOf } from "./form-parts.ts";
import { rememberPlace } from "./keep-place.ts";
import { sayLostInputs } from "./lost-inputs.ts";
import type { OpenedForm } from "./opened-form.ts";
import { OwnInputs, sayTimeOpen } from "./own-inputs.tsx";
import { Paragraphs } from "./paragraphs.tsx";
import { servedBy } from "./served.ts";
import { Unseen } from "./unseen.tsx";

/** The page of the form, with the action that a browser without JavaScript sends it to. */
function addressFor(action: string) {
  const [path = "/", search] = addressOfPage().split("?");
  const query = new URLSearchParams(search);
  query.set(actionParameter, action);
  return `${path}?${query}`;
}

function SignInFirst({
  id,
  offered,
  answer,
}: {
  readonly id: string;
  readonly offered: OpenedForm["signIn"];
  readonly answer: FormAnswer | null;
}) {
  const hydrated = useHydrated();
  const at = hydrated && answer ? answer.signInAt : offered?.at;
  if (!at) return null;

  const nativeOnly = !offered?.hasPrivateOrFile && !answer?.signInAt;
  if (nativeOnly && hydrated) return null;
  const page = formPage(addressOfPage());
  const returnTo = hydrated ? page : `${page}#${id}`;
  const row = { gridColumn: "1 / -1" };
  const link = (
    <p style={row}>
      <a
        href={`${at}?${new URLSearchParams({ returnTo })}`}
        target={hydrated ? "_blank" : undefined}
        rel="noopener"
      >
        {hydrated ? signInTab() : offered?.first}
      </a>
    </p>
  );
  return nativeOnly ? (
    <noscript data-pakshi-sign-in="" style={row}>
      {link}
    </noscript>
  ) : (
    link
  );
}

/** Goes to the first input with a mistake, in the order of the page, or else back to the button. */
function goToMistake(
  form: HTMLFormElement,
  fields: { readonly [name: string]: string },
  button: HTMLElement | null,
) {
  const wrong = [...form.elements].find((one) => (one.getAttribute("name") ?? "") in fields);
  if (wrong instanceof HTMLElement) wrong.focus();
  else button?.focus();
}

type ActionFormProps<I, V, C extends string, F extends Partial<I>> = Omit<
  ComponentProps<"form">,
  "action" | "method" | "onSubmit" | "children" | "id"
> & {
  /** What it runs. */
  action: Action<I, V, C>;
  /**
   * What the visitor doesn't type, such as the ID of the class. It also tells several forms of one
   * action from each other, and after a sign-in it says which one goes on. So it has to be the same each
   * time that the page opens. What stands in an input at first is its `defaultValue`.
   */
  values?: F & { readonly [K in Exclude<keyof F, keyof I>]: never };
  /**
   * Shown in place of the form on success. Without it, the form resets and `form.done` is true.
   * If the visitor made more edits while waiting, the form keeps them and shows the thanks below.
   * An empty line begins a paragraph.
   */
  thanks?: string;
  /** Your design around that text, as in `(text) => <div className="card">{text}</div>`. */
  showThanks?: (text: ReactNode) => ReactNode;
  /** Your inputs and the button, as a function that gets `form`. */
  children: FormChildren<Omit<I, keyof F>, C>;
};

/**
 * A form that runs an action. It works without JavaScript. On a mistake it keeps what the visitor typed,
 * says what is wrong with each input, and goes to the first one unless the visitor has made more edits.
 * With JavaScript, the same tab can resume a submission after sign-in for up to 15 minutes.
 * Private values and files over 10 MiB in total cannot wait. For those, or without JavaScript,
 * use the sign-in link before filling it out.
 *
 * ```tsx
 * <ActionForm action={book} values={{ classId }} thanks="See you there!">
 *   {(form) => (
 *     <>
 *       <input {...form.field("note")} aria-label="A note for the teacher" />
 *       {form.errors.note}
 *       <button disabled={form.pending}>Book</button>
 *     </>
 *   )}
 * </ActionForm>
 * ```
 */
export function ActionForm<I, V, C extends string, F extends Partial<I> = {}>(
  props: ActionFormProps<I, V, C, F>,
): ReactNode {
  const id = useId();
  const { action, values } = props;
  const served = servedBy(action);
  // SAFETY: The input of an action is made of fields, and those are such values.
  const fixed = values ? hiddenText(values as ValueObject) : "";
  const [opening] = useState(() => openForm(served, { id, fixed }));
  const opened = opening instanceof Promise ? use(opening) : opening;
  if (!opened) return <Unseen messages={[formMissing()]} />;
  return <OpenActionForm {...props} id={id} opened={opened} />;
}

function OpenActionForm<I, V, C extends string, F extends Partial<I> = {}>({
  action,
  values,
  thanks,
  showThanks = (text) => text,
  children,
  id,
  opened,
  ...props
}: ActionFormProps<I, V, C, F> & { readonly id: string; readonly opened: OpenedForm }): ReactNode {
  const router = useRouter();
  const { url, send, comeBack } = servedBy(action);
  // SAFETY: The input of an action is made of fields, and those are such values.
  const given = values as ValueObject | undefined;
  const fixed = given ? hiddenText(given) : "";
  const known = `${url} ${fixed}`;
  const [{ answer, edited }, setResult] = useState<{ answer: FormAnswer | null; edited: boolean }>({
    answer: opened.posted?.answer ?? null,
    edited: false,
  });
  const [filled, setFilled] = useState<Filled | null>(
    opened.posted && { typed: opened.posted.typed, files: [] },
  );
  const [pending, setPending] = useState(false);
  const mount = useRef<HTMLDivElement>(null);
  const element = useRef<HTMLFormElement>(null);
  const pressed = useRef<HTMLElement>(null);
  const thanked = useRef<HTMLDivElement>(null);
  const sending = useRef<{ draft: ReturnType<typeof watchDraft>; goBack: () => void } | null>(null);

  const [show] = useState(() => async (ask: () => Promise<FormAnswer>, place?: HTMLElement) => {
    // Two clicks can come before the button is off.
    if (sending.current || !element.current) return;
    const request = { draft: watchDraft(element.current), goBack: rememberPlace(place ?? null) };
    sending.current = request;
    setPending(true);
    try {
      const came = await ask();
      const edited = request.draft.hasEdits();
      setResult({ answer: came, edited });
      if (came.ok && !edited) setFilled(null);
    } finally {
      sending.current = null;
      setPending(false);
    }
    // Its row can be gone by now, and then no effect of this form runs any more.
    request.goBack();
  });
  useEffect(() => {
    if (!send || !comeBack) return;
    const goOn = async () => {
      const waiting = await takeBack(known);
      if (!waiting) return;
      const { inputs: before, forWhom } = waiting;
      await show(async () => {
        await router.navigate({ href: formPage(location.href), replace: true });
        const { goesOn, message } = await comeBack(forWhom);
        if (before.length && !sending.current?.draft.hasEdits())
          setFilled(filledWith(before, goesOn));
        if (goesOn) {
          const body = formOf(before);
          if (opened.turnstile && mount.current) {
            const error = await addProof(body, mount.current, opened.turnstile);
            if (error) return error;
          }
          return send(body, known);
        }
        return { ok: false, code: "sign_in", message, fields: {} };
      });
    };
    goOn().catch(console.error);
  }, [known, send, comeBack, router, show, opened.turnstile]);
  useLayoutEffect(() => {
    if (!element.current || !filled) return;
    putFiles(element.current, filled.files);
    // Restoring a submission after sign-in isn't a new edit.
    sending.current?.draft.reset();
  }, [filled]);
  useLayoutEffect(() => {
    const form = element.current;
    if (!answer || edited) return;
    if (!answer.ok) {
      if (form) goToMistake(form, answer.fields, pressed.current);
      return;
    }
    form?.reset();
    if (pressed.current) rememberPlace(thanked.current ?? pressed.current)();
  }, [answer, edited]);

  useEffect(() => sayLostInputs(element.current, "An <ActionForm>", opened.inputs));

  const isDone = answer ? answer.ok : opened.isDone;
  const message =
    isDone && thanks !== undefined && !pending ? showThanks(<Paragraphs text={thanks} />) : null;
  if (isDone && thanks !== undefined && !edited)
    return (
      <div id={id} ref={thanked} tabIndex={-1} data-form={JSON.stringify(opened)}>
        {message}
      </div>
    );

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { submitter } = event;
    pressed.current = submitter;
    const form = new FormData(event.currentTarget, submitter);
    if (send)
      show(async () => {
        if (opened.turnstile && mount.current) {
          const error = await addProof(form, mount.current, opened.turnstile);
          if (error) return error;
        } else if (holdsText(form, opened.inputs)) await sayTimeOpen(form);
        return send(form, known);
      }, submitter ?? event.currentTarget).catch(console.error);
  }

  const errors = answer && !answer.ok ? answer.fields : {};
  const { parts, unseen } = partsOf({
    id,
    inputs: opened.inputs,
    fixed: Object.keys(given ?? {}),
    typed: filled?.typed ?? null,
    errors,
    refused:
      answer && !answer.ok && !(opened.turnstile && pending) && !Object.keys(errors).length
        ? { code: answer.code, message: answer.message }
        : null,
    pending,
    done: isDone,
  });
  // SAFETY: The types of the action name its inputs and its codes. In here, both are any text.
  const content = (children as (form: AnyFormParts) => ReactNode)(parts);
  return (
    <form
      {...props}
      id={id}
      ref={element}
      action={url === undefined ? undefined : addressFor(url)}
      method="post"
      encType="multipart/form-data"
      onSubmit={submit}
      onInputCapture={(event) => {
        sending.current?.draft.touch();
        props.onInputCapture?.(event);
      }}
      onClickCapture={(event) => {
        sending.current?.draft.touch();
        props.onClickCapture?.(event);
      }}
      onFocusCapture={(event) => {
        if (sending.current) sending.current.goBack = rememberPlace(event.target);
        props.onFocusCapture?.(event);
      }}
      data-form={JSON.stringify(opened)}
    >
      {/* A browser can have filled in the hidden one. After a refusal it's empty again. */}
      <OwnInputs key={answer ? "again" : "first"} />
      {given && <input type="hidden" name={inputs.values} value={fixed} />}
      {!answer?.ok && <SignInFirst id={id} offered={opened.signIn} answer={answer} />}
      {/* Inputs only look at their start when they are new. */}
      <Fragment key={filled ? "filled" : "empty"}>{content}</Fragment>
      {opened.turnstile && (
        <div ref={mount}>
          <noscript>{opened.scriptsRequired}</noscript>
        </div>
      )}
      <Unseen messages={unseen()} />
      {thanks !== undefined && (
        <div aria-live="polite" style={{ display: "contents" }}>
          {message}
        </div>
      )}
    </form>
  );
}
