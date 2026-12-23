import type { PublishedForm, Question, SubmitInput } from "@pakshi/forms";
import { useHydrated } from "@tanstack/react-router";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { formatDay } from "../dates";
import {
  type Enquiry,
  type Entry,
  answerQuestion,
  formLocale,
  newAttempt,
  projectEnquiry,
  sendEnquiry,
  settleEnquiry,
  startEnquiry,
} from "../enquiry";
import { type Locale, defaultLocale } from "../locale";
import { formatQuantity, messages } from "../messages";
import { Button } from "./button";
import { QuestionField } from "./question-field";
import { Stop, type StopState } from "./stop";

const EnquiryContext = createContext<{
  stored: Enquiry | null;
  setStored: React.Dispatch<React.SetStateAction<Enquiry | null>>;
} | null>(null);

/** Keeps an unfinished enquiry in memory while the visitor changes language or checks the calendar. */
export function EnquiryProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<Enquiry | null>(null);
  const value = useMemo(() => ({ stored, setStored }), [stored]);
  return <EnquiryContext value={value}>{children}</EnquiryContext>;
}

function useEnquiry(publishedForm: PublishedForm) {
  const context = useContext(EnquiryContext);
  if (!context) throw new Error("EnquiryForm needs an EnquiryProvider");
  const { stored, setStored } = context;
  return {
    enquiry: stored ?? startEnquiry(publishedForm),
    update: (change: (enquiry: Enquiry) => Enquiry) => {
      setStored((current) => change(current ?? startEnquiry(publishedForm)));
    },
  };
}

function describeEntry(question: Question, entry: Entry, locale: Locale) {
  const [value = ""] = entry;
  switch (question.control) {
    case "checkbox":
      return entry.length > 0 ? messages[locale].yes : messages[locale].no;
    case "integer":
    case "number":
      return formatQuantity(Number(value), locale);
    case "date":
      return formatDay(value, locale, { day: "numeric", month: "long", year: "numeric" });
    case "choice":
    case "multiChoice":
      return new Intl.ListFormat(locale).format(
        question.options
          .filter((option) => entry.includes(option))
          .map((option) => question.optionLabels?.[option] ?? option),
      );
    default:
      return value;
  }
}

interface EnquiryFormProps {
  publishedForm: PublishedForm;
  locale: Locale;
}

export function EnquiryForm({ publishedForm, locale }: EnquiryFormProps) {
  const t = messages[locale];
  const hydrated = useHydrated();
  const { enquiry, update } = useEnquiry(publishedForm);
  const { form, entries, problems, submission } = enquiry;

  const top = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const formElement = useRef<HTMLFormElement>(null);
  const nextFocus = useRef<"top" | "notice" | "step" | "problem" | null>(null);
  useEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target === "top") top.current?.focus();
    if (target === "notice") notice.current?.focus();
    if (target === "problem") {
      formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
    if (target === "step") {
      const step = formElement.current?.querySelector('[aria-current="step"]');
      step?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
      step?.scrollIntoView({ block: "nearest" });
    }
  });

  if (submission.status === "accepted") {
    return (
      <div tabIndex={-1} ref={notice} className="outline-none">
        <h2>{t.requestReceived}</h2>
        <p className="my-5 leading-relaxed">{t.requestReceivedHint}</p>
        <p>{t.yourReference}</p>
        <output className="text-xl font-bold break-all">{submission.receipt}</output>
        <p className="mt-8">
          <button
            type="button"
            className="link py-1 font-medium"
            onClick={() => {
              nextFocus.current = "top";
              update(() => startEnquiry(form));
            }}
          >
            {t.planAnotherWalk}
          </button>
        </p>
      </div>
    );
  }

  const writtenIn = formLocale(form, locale);
  const lang =
    writtenIn || locale === defaultLocale ? undefined : (form.locales?.[0] ?? defaultLocale);
  const { steps, answers, errors } = projectEnquiry(enquiry, writtenIn);
  const current = Math.min(enquiry.step, steps.length - 1);
  const last = current === steps.length - 1;
  const sending = submission.status === "sending";
  const retry = submission.status === "retry";
  const stopped = submission.status === "conflict" || submission.status === "forbidden";

  function send(attempt: SubmitInput) {
    update((enquiry) => ({ ...enquiry, problems: new Map(), submission: { status: "sending" } }));
    sendEnquiry(attempt)
      .then((result) => {
        nextFocus.current = "notice";
        update((enquiry) => settleEnquiry(enquiry, result));
      })
      .catch(() => {
        nextFocus.current = "notice";
        update((enquiry) => ({ ...enquiry, submission: { status: "retry", attempt } }));
      });
  }

  function moveTo(step: number) {
    nextFocus.current = "step";
    update((enquiry) => ({
      ...enquiry,
      step,
      problems: new Map(),
      submission: { status: "idle" },
    }));
  }

  function proceed(fields: HTMLFormControlsCollection) {
    // The browser reports a half-typed date or number as empty.
    const unreadable = new Set(
      Array.from(fields).flatMap((field) =>
        field instanceof HTMLInputElement && field.validity.badInput ? [field.name] : [],
      ),
    );
    const found = new Map<string, string>();
    for (const { id, control } of steps[current]?.questions ?? []) {
      const problem = unreadable.has(id) ? control : errors.get(id);
      if (problem) found.set(id, problem);
    }
    if (found.size > 0) {
      nextFocus.current = "problem";
      update((enquiry) => ({ ...enquiry, problems: found }));
    } else if (last) {
      send(newAttempt(form, answers, writtenIn));
    } else {
      moveTo(current + 1);
    }
  }

  const fields = (questions: readonly Question[]) => (
    <div className="grid min-w-0 gap-5">
      {questions.map((question) => (
        <QuestionField
          key={`${question.id}:${question.control}`}
          question={question}
          entry={entries.get(question.id) ?? []}
          problem={problems.get(question.id)}
          onChange={(entry) => update((enquiry) => answerQuestion(enquiry, question.id, entry))}
          locale={locale}
          lang={lang}
        />
      ))}
    </div>
  );

  const action = !stopped && (
    <Button
      type="submit"
      disabled={!hydrated}
      pending={sending}
      className="mt-6 w-full disabled:cursor-progress sm:mt-8"
    >
      {sending ? t.sending : retry ? t.retryEnquiry : last ? t.sendEnquiry : t.continue}
    </Button>
  );

  // An answer can reveal the second step, so the layout can't depend on how many are visible now.
  const hasSteps = form.questions.some(({ step }, index) => index > 0 && step);
  const locked = sending || retry || stopped;
  return (
    <form
      ref={formElement}
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (sending) return;
        if (retry) send(submission.attempt);
        else proceed(event.currentTarget.elements);
      }}
    >
      <div ref={top} tabIndex={-1} className="outline-none">
        <h2>{t.planWalk}</h2>
        <p className="mt-3 mb-6 leading-relaxed text-slate-600 sm:mt-4 sm:mb-8">
          {t.planWalkIntro}
        </p>
      </div>
      {submission.status !== "idle" && submission.status !== "sending" && (
        <div ref={notice} tabIndex={-1} role="alert" className="mb-6 rounded-lg bg-amber-100 p-4">
          {t.enquiryNotices[submission.status]}
        </div>
      )}
      <noscript>{t.scriptNeededToSend}</noscript>
      {hasSteps ? (
        <ol className="route trail">
          {steps.map(({ title = t.firstStep, questions }, index) => {
            const state: StopState =
              index < current ? "passed" : index === current ? "here" : "ahead";
            return (
              <Stop key={index} state={state}>
                <h3 tabIndex={-1} lang={lang} className="outline-none">
                  {title}
                </h3>
                {state === "passed" && (
                  <>
                    <dl className="mt-3 grid gap-3">
                      {questions
                        .filter(({ id }) => Object.hasOwn(answers, id))
                        .map((question) => (
                          <div key={question.id}>
                            <dt lang={lang} className="text-sm text-slate-600">
                              {question.label}
                            </dt>
                            <dd className="line-clamp-3 whitespace-pre-line">
                              {describeEntry(question, entries.get(question.id) ?? [], locale)}
                            </dd>
                          </div>
                        ))}
                    </dl>
                    {!locked && (
                      <button
                        type="button"
                        className="link mt-2 py-1 font-medium"
                        onClick={() => moveTo(index)}
                      >
                        {t.change} <span className="sr-only">{title}</span>
                      </button>
                    )}
                  </>
                )}
                {state === "here" && (
                  <>
                    <fieldset disabled={locked} className="mt-4 min-w-0">
                      {fields(questions)}
                    </fieldset>
                    {action}
                  </>
                )}
              </Stop>
            );
          })}
        </ol>
      ) : (
        <>
          <fieldset disabled={locked} className="min-w-0">
            {steps[0]?.title && (
              <h3 lang={lang} className="mb-4 text-xl font-bold tracking-tight">
                {steps[0].title}
              </h3>
            )}
            {fields(steps[0]?.questions ?? [])}
          </fieldset>
          {action}
        </>
      )}
    </form>
  );
}
