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
  chooseFile,
  filesToUpload,
  formLocale,
  keepUpload,
  newAttempt,
  projectEnquiry,
  sendEnquiry,
  settleEnquiry,
  settleFailedUpload,
  startEnquiry,
} from "../enquiry";
import { uploadFile } from "../files";
import { type Locale, defaultLocale } from "../locale";
import { formatQuantity, messages } from "../messages";
import { Button } from "./button";
import { FileField } from "./file-field";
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
  const { form, entries, attachments, problems, submission } = enquiry;

  const top = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const formElement = useRef<HTMLFormElement>(null);
  const nextFocus = useRef<"top" | "notice" | "step" | "problem" | "submit" | null>(null);
  useEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target === "top") top.current?.focus();
    if (target === "notice") notice.current?.focus();
    if (target === "problem") {
      formElement.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"], button[data-invalid]')
        ?.focus();
    }
    if (target === "submit") {
      formElement.current?.querySelector<HTMLElement>('[type="submit"]')?.focus();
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
  const uploading = submission.status === "uploading";
  const sending = submission.status === "sending";
  const pending = uploading || sending;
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

  /** The form stays locked meanwhile, so the answers can't change before they are sent. */
  async function uploadThenMoveOn() {
    const upload = new AbortController();
    let ready = enquiry;
    for (const { question, attachment } of filesToUpload(enquiry, current)) {
      const { filename } = attachment;
      const showProgress = (progress: number) => {
        if (upload.signal.aborted) return;
        update((enquiry) => ({
          ...enquiry,
          problems: new Map(),
          submission: { status: "uploading", filename, progress, upload },
        }));
      };
      showProgress(0);
      const result = await uploadFile({
        question: question.id,
        revision: form.revision,
        attachment,
        signal: upload.signal,
        onProgress: showProgress,
      }).catch(() => ({ status: "lost" }) as const);
      if (upload.signal.aborted) return;
      if (result.status !== "uploaded") {
        nextFocus.current = result.status === "changed" ? "notice" : "problem";
        update((enquiry) => settleFailedUpload(enquiry, question.id, result));
        return;
      }
      ready = keepUpload(ready, question.id, result.id);
      update((enquiry) => keepUpload(enquiry, question.id, result.id));
    }
    if (last) send(newAttempt(ready, writtenIn));
    else moveTo(current + 1);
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
    } else {
      uploadThenMoveOn().catch(reportError);
    }
  }

  const fields = (questions: readonly Question[]) => (
    <div className="grid min-w-0 gap-5">
      {questions.map((question) => {
        const { id, control } = question;
        const shared = { problem: problems.get(id), locale, lang };
        return control === "file" ? (
          <FileField
            key={`${id}:${control}`}
            {...shared}
            question={question}
            attachment={attachments.get(id)}
            onChange={(file) => update((enquiry) => chooseFile(enquiry, question, file))}
          />
        ) : (
          <QuestionField
            key={`${id}:${control}`}
            {...shared}
            question={question}
            entry={entries.get(id) ?? []}
            onChange={(entry) => update((enquiry) => answerQuestion(enquiry, id, entry))}
          />
        );
      })}
    </div>
  );

  const label = retry ? t.retryEnquiry : last ? t.sendEnquiry : t.continue;
  const action = !stopped && (
    <>
      <Button
        type="submit"
        disabled={!hydrated}
        pending={pending}
        className="mt-6 w-full disabled:cursor-progress sm:mt-8"
      >
        {uploading ? t.uploading : sending ? t.sending : label}
      </Button>
      {uploading && (
        <div className="mt-4 flex items-center gap-x-5">
          <label className="grid min-w-0 flex-1 gap-1">
            <span className="truncate text-sm text-slate-600">{submission.filename}</span>
            <progress value={submission.progress} className="upload-progress" />
          </label>
          <button
            type="button"
            className="link py-1 font-medium"
            onClick={() => {
              submission.upload.abort();
              nextFocus.current = "submit";
              update((enquiry) => ({ ...enquiry, submission: { status: "idle" } }));
            }}
          >
            {t.cancelUpload}
          </button>
        </div>
      )}
    </>
  );

  // An answer can reveal the second step, so the layout can't depend on how many are visible now.
  const hasSteps = form.questions.some(({ step }, index) => index > 0 && step);
  const locked = pending || retry || stopped;
  return (
    <form
      ref={formElement}
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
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
      {submission.status !== "idle" && !pending && (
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
                    <fieldset disabled={!hydrated || locked} className="mt-4 min-w-0">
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
          <fieldset disabled={!hydrated || locked} className="min-w-0">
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
