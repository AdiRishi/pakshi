import type { PublishedForm, Question, SubmitInput, SubmitResult } from "@pakshi/forms";
import { useHydrated } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

type Submission =
  | { status: "idle" | "sending" }
  | { status: "retry"; attempt: SubmitInput }
  | SubmitResult;

function collectAnswers(form: PublishedForm, fields: FormData): SubmitInput {
  const answers = Object.fromEntries(
    form.questions.flatMap<[string, string | number]>(({ id, control }) => {
      const value = fields.get(id);
      if (!value || value instanceof File) return [];
      return [[id, control === "integer" ? Number(value) : value]];
    }),
  );
  return { revision: form.revision, idempotencyKey: crypto.randomUUID(), answers };
}

async function send(attempt: SubmitInput): Promise<SubmitResult> {
  const guest = await fetch("/api/guest", { method: "POST" });
  if (!guest.ok) throw new Error("Guest unavailable");
  const response = await fetch("/api/group-enquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attempt),
  });
  if (!response.ok) throw new Error("Enquiry unavailable");
  return response.json();
}

function Field({ question, error }: { question: Question; error: string | undefined }) {
  const { id, control, label, required } = question;
  const props = {
    id: `question-${id}`,
    name: id,
    required,
    "aria-invalid": Boolean(error),
    "aria-describedby": error ? `error-${id}` : undefined,
  };
  return (
    <div className="grid min-w-0 gap-2">
      <div>
        <label className="font-bold" htmlFor={props.id}>
          {label}
        </label>
        {!required && <span className="ml-2 text-sm text-slate-600">Optional</span>}
      </div>
      {control === "choice" ? (
        <select {...props}>
          <option value="">Choose an option</option>
          {question.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : control === "integer" ? (
        <input {...props} type="number" inputMode="numeric" min={question.min} max={question.max} />
      ) : control === "date" ? (
        <input {...props} type="date" />
      ) : (
        <input
          {...props}
          type={id === "email" ? "email" : "text"}
          autoComplete={id === "email" ? "email" : undefined}
          maxLength={question.maxLength}
        />
      )}
      {error && (
        <p className="text-sm text-red-800" id={`error-${id}`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function Enquiry({ initialForm }: { initialForm: PublishedForm }) {
  const hydrated = useHydrated();
  const [form, setForm] = useState(initialForm);
  const [submission, setSubmission] = useState<Submission>({ status: "idle" });
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (submission.status !== "idle" && submission.status !== "sending") notice.current?.focus();
  }, [submission]);

  if (submission.status === "accepted") {
    return (
      <div tabIndex={-1} ref={notice}>
        <h2>Request received</h2>
        <p className="my-5">
          Your walk isn't booked yet. We'll check with a walk leader and email you about
          availability.
        </p>
        <p>Your reference</p>
        <output className="text-xl font-bold break-all">{submission.receipt}</output>
      </div>
    );
  }

  const sending = submission.status === "sending";
  const retry = submission.status === "retry";
  const stopped = submission.status === "conflict" || submission.status === "forbidden";
  return (
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        const attempt = retry
          ? submission.attempt
          : collectAnswers(form, new FormData(event.currentTarget));
        setSubmission({ status: "sending" });
        send(attempt)
          .then((result) => {
            if (result.status === "changed") setForm(result.form);
            setSubmission(result);
          })
          .catch(() => setSubmission({ status: "retry", attempt }));
      }}
    >
      <h2>Plan a private walk</h2>
      <p className="mt-3 mb-6 leading-relaxed text-slate-600 sm:mt-4 sm:mb-8">
        We'll check when a walk leader is free and email you to confirm a date.
      </p>
      {!sending && submission.status !== "idle" && (
        <div ref={notice} tabIndex={-1} role="alert" className="mb-6 rounded-lg bg-amber-100 p-4">
          {retry && "We didn't get a reply. Retry to check your request without sending it twice."}
          {submission.status === "invalid" && "Check the highlighted answers and try again."}
          {submission.status === "changed" &&
            "Our questions have changed. Review your answers before sending."}
          {submission.status === "conflict" &&
            "You already sent this request with different answers. We kept the original."}
          {submission.status === "forbidden" &&
            "We couldn't verify this request. Use the browser you started with and allow cookies."}
        </div>
      )}
      <noscript>Enable JavaScript to send your enquiry.</noscript>
      <fieldset disabled={sending || retry || stopped} className="grid min-w-0 gap-5">
        {form.questions.map((question) => (
          <Field
            key={`${question.id}:${question.control}`}
            question={question}
            error={submission.status === "invalid" ? submission.errors[question.id] : undefined}
          />
        ))}
      </fieldset>
      {!stopped && (
        <button
          type="submit"
          disabled={!hydrated || sending}
          className="bg-ocean hover:bg-ink mt-6 w-full rounded-lg px-5 py-4 font-bold text-white disabled:cursor-progress sm:mt-8"
        >
          {sending ? "Sending…" : retry ? "Retry enquiry" : "Send enquiry"}
        </button>
      )}
    </form>
  );
}
