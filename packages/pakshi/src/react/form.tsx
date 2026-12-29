import { formAnchor, formInputs } from "@repo/definition/wire";
import {
  use,
  useState,
  useTransition,
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
} from "react";

import { sentForm, thanksOf, wasSent } from "#form-page";

import { connectionBroke, formMissing } from "../page/offline.ts";
import {
  type AnyFormParts,
  type FormChildren,
  type FormInput,
  type FormName,
  partsOf,
} from "./form-parts.ts";
import { sayLostInputs } from "./lost-inputs.ts";
import { OwnInputs, sayTimeOpen } from "./own-inputs.tsx";
import { Paragraphs } from "./paragraphs.tsx";
import { QuestionInput } from "./question-input.tsx";
import { formPath } from "./questions.ts";
import { Unseen } from "./unseen.tsx";

/** `thanks` is what staff say in Studio in the place of the page, or `null`. */
interface Sent {
  readonly sent: true;
  readonly thanks: string | null;
}
/** What the Runtime answers to a browser with JavaScript. */
export type FormAnswer = Sent | Problems;
interface Problems {
  readonly message: string;
  readonly errors: { readonly [field: string]: string };
}

async function send(to: string, body: FormData): Promise<FormAnswer> {
  try {
    const response = await fetch(formPath(to), {
      method: "POST",
      body,
      headers: { Accept: "application/json" },
    });
    // SAFETY: Only the Runtime answers here, always in this form.
    return (await response.json()) as FormAnswer;
  } catch {
    return { message: connectionBroke(), errors: {} };
  }
}

/**
 * Sends its inputs to a collection made with form(). Name each input after its field. If staff added
 * questions, it shows them between your inputs and the button. It works without JavaScript.
 */
export function Form<const N extends FormName>({
  to,
  button,
  thanks,
  showThanks = (text) => text,
  children,
  ...props
}: Omit<ComponentProps<"form">, "action" | "method" | "onSubmit" | "children"> & {
  /** The name of a collection made with `form()`. */
  to: N;
  /** Such as `<button>Send</button>`. */
  button: ReactNode;
  /**
   * Shown instead of the form after it was sent. Staff can write another text in Studio. An empty
   * line begins a paragraph.
   */
  thanks: string;
  /** Your design around that text, whoever wrote it, as in `(text) => <div className="card">{text}</div>`. */
  showThanks?: (text: ReactNode) => ReactNode;
  /** Your inputs, or a function that gets `form.field("name")` for them, with everything from their field. */
  children: ReactNode | FormChildren<FormInput<N>>;
}): ReactNode {
  const [sent, setSent] = useState<Pick<Sent, "thanks"> | null>(() =>
    wasSent(to) ? { thanks: thanksOf(to) } : null,
  );
  const [pending, startSending] = useTransition();
  const [problems, setProblems] = useState<Problems | null>(null);
  const anchor = formAnchor(to);
  if (sent)
    return (
      <div id={anchor} data-thanks={sent.thanks ?? undefined}>
        {showThanks(<Paragraphs text={sent.thanks ?? thanks} />)}
      </div>
    );

  const asked = sentForm(to);
  const opened = asked instanceof Promise ? use(asked) : asked;
  if (!opened) return <Unseen messages={[formMissing()]} />;
  const { questions, inputs } = opened;
  const errors = problems?.errors ?? {};
  // What is about a group stands at its first input, and what has none stands above the button.
  const placeOf = (name: string) =>
    name in inputs ? name : Object.keys(inputs).find((input) => input.startsWith(`${name}.`));
  const isQuestion = (name: string) => questions.some(({ id }) => name === `answers.${id}`);
  const placed = Object.entries(errors).filter(([name]) => !isQuestion(name));
  const nowhere = placed.flatMap(([name, text]) => (placeOf(name) === undefined ? [text] : []));
  const message = problems && { code: "invalid", message: problems.message };
  const { parts, unseen } = partsOf({
    id: anchor,
    inputs,
    fixed: [],
    typed: null,
    errors: Object.fromEntries(
      placed.flatMap(([name, text]) => {
        const input = placeOf(name);
        return input === undefined ? [] : [[input, text]];
      }),
    ),
    refused: message,
    pending,
    // Then `thanks` stands in its place.
    done: false,
  });

  const content =
    children instanceof Function
      ? // SAFETY: The types name the inputs of this form. In here, they are any text.
        (children as (form: AnyFormParts) => ReactNode)(parts)
      : children;

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const written = new FormData(event.currentTarget);
    if (!pending)
      startSending(async () => {
        await sayTimeOpen(written);
        const answer = await send(to, written);
        if ("sent" in answer) setSent(answer);
        else setProblems(answer);
      });
  }

  return (
    <form
      id={anchor}
      ref={(form) => sayLostInputs(form, `<Form to="${to}">`, inputs)}
      {...props}
      action={formPath(to)}
      method="post"
      encType="multipart/form-data"
      onSubmit={submit}
      data-form={JSON.stringify(opened)}
    >
      {/* A browser can have filled in the hidden one. After a refusal it's empty again. */}
      <OwnInputs key={problems ? "again" : "first"} />
      {questions[0] && (
        <input type="hidden" name={formInputs.questions} value={questions[0].revision} />
      )}
      {content}
      {questions.map((question) => (
        <QuestionInput
          key={`${question.revision}:${question.id}`}
          question={question}
          error={errors[`answers.${question.id}`]}
        />
      ))}
      <Unseen messages={[...nowhere, ...unseen()]} />
      {button}
    </form>
  );
}
