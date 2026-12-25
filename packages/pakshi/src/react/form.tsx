import { formAnchor, formInputs } from "@repo/definition/wire";
import {
  use,
  useState,
  useTransition,
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
} from "react";

import { questionsOf, wasSent } from "#form-page";

import { OwnInputs } from "./own-inputs.tsx";
import { QuestionInput } from "./question-input.tsx";
import { formPath } from "./questions.ts";

/** What the Runtime answers to a browser with JavaScript. */
export type FormAnswer = { readonly sent: true } | Problems;
interface Problems {
  readonly message: string;
  readonly errors: { readonly [field: string]: string };
}

const unreachable: Problems = { message: "This couldn't be sent. Please try again.", errors: {} };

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
    return unreachable;
  }
}

/**
 * Sends its inputs to a collection made with form(). Name each input after its field. If staff added
 * questions, it shows them between your inputs and the button. It works without JavaScript.
 */
export function Form({
  to,
  button,
  thanks,
  children,
  ...props
}: Omit<ComponentProps<"form">, "action" | "method" | "onSubmit" | "children"> & {
  /** The name of the collection in `data`. */
  to: string;
  /** Such as `<button>Send</button>`. */
  button: ReactNode;
  /** Shown instead of the form after it was sent. */
  thanks: ReactNode;
  children:
    | ReactNode
    | ((state: { pending: boolean; errors: { readonly [field: string]: string } }) => ReactNode);
}): ReactNode {
  const [sent, setSent] = useState(() => wasSent(to));
  const [pending, startSending] = useTransition();
  const [problems, setProblems] = useState<Problems | null>(null);
  const anchor = formAnchor(to);
  if (sent) return <div id={anchor}>{thanks}</div>;

  const asked = questionsOf(to);
  const questions = asked instanceof Promise ? use(asked) : asked;
  const errors = problems?.errors ?? {};

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const written = new FormData(event.currentTarget);
    written.set(formInputs.waited, String(Math.round(performance.now())));
    if (!pending)
      startSending(async () => {
        const answer = await send(to, written);
        if ("sent" in answer) setSent(true);
        else setProblems(answer);
      });
  }

  return (
    <form
      id={anchor}
      {...props}
      action={formPath(to)}
      method="post"
      encType="multipart/form-data"
      onSubmit={submit}
      data-questions={JSON.stringify(questions)}
    >
      <OwnInputs />
      {children instanceof Function ? children({ pending, errors }) : children}
      {questions.map((question) => (
        <QuestionInput
          key={question.id}
          question={question}
          error={errors[`answers.${question.id}`]}
        />
      ))}
      {problems && <p role="alert">{problems.message}</p>}
      {button}
    </form>
  );
}
