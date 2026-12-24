import {
  localizeQuestion,
  projectForm,
  StaffError,
  type Channel,
  type Question,
  type SubmissionDetail,
} from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Download,
  Mail,
  MailOpen,
  Reply,
  RotateCw,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api, can, formsQuery, submissionQuery } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Segments } from "../components/segments.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import {
  capitalize,
  displayName,
  formatAnswer,
  formatBytes,
  formatMoment,
  isEmail,
} from "../format.ts";
import { fileTypeNames } from "../forms/files.ts";
import { useLanguageName, useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { DeleteRequest } from "./delete-request.tsx";
import { desktop, useInboxFilters, useMark, useOpenNext, useRetryDelivery } from "./inbox-data.ts";
import { contactOf } from "./summary.ts";

export function SubmissionPage() {
  const { t } = useTranslation();
  const { receipt } = useParams({ from: "/inbox/$receipt" });
  const { search } = useInboxFilters();
  const submission = useQuery(submissionQuery(receipt));
  // Someone else, or the schedule, can delete a request that is still in the cache.
  const gone = submission.error instanceof StaffError && submission.error.status === 404;

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pt-3 pb-16 lg:px-10 lg:pt-5">
      <Link
        to="/inbox"
        search={search}
        className="text-muted -ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 lg:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("inbox.back")}
      </Link>
      {submission.data && !gone ? (
        <Submission key={receipt} submission={submission.data} />
      ) : submission.isError ? (
        <LoadFailed error={submission.error} retry={() => submission.refetch()} />
      ) : (
        <Loading rows={4} />
      )}
    </div>
  );
}

function Submission({ submission }: { submission: SubmissionDetail }) {
  const { t, i18n } = useTranslation();
  const clock = useClock();
  const languageName = useLanguageName();
  const session = useSession();
  const { data: forms = [] } = useQuery(formsQuery);
  const { mutate: mark } = useMark();
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  const { receipt, answers, questions, notification, webhook, read, submittedAt } = submission;
  const canManage = can(session, "forms.inbox.manage");
  const form = forms.find(({ id }) => id === submission.form);
  const formName = displayName(submission.form);
  const contact = contactOf(answers);

  const siteLanguage = form?.locales?.[0];
  const sentIn = submission.locale ?? siteLanguage;
  const [chosen, setChosen] = useState<string>();
  const language = chosen ?? sentIn;
  const languages = new Set(
    [
      sentIn,
      siteLanguage,
      ...questions.flatMap((question) => Object.keys(question.translations ?? {})),
    ].filter((name) => name !== undefined),
  );
  // The visitor's own words come first. Staff who don't read that language can switch.
  const foreign = sentIn !== undefined && sentIn.split("-")[0] !== i18n.language;
  const { steps } = projectForm(questions, answers, language);
  const shown = new Set(steps.flatMap((step) => step.questions.map(({ id }) => id)));
  const hidden = questions
    .filter(({ id }) => !shown.has(id))
    .map((question) => localizeQuestion(question, language));
  const asked = new Set(questions.map(({ id }) => id));
  const added = (form?.questions ?? [])
    .filter(({ id }) => !asked.has(id))
    .map((question) => localizeQuestion(question, language));

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    // The list that held the focus is hidden on small screens.
    if (!desktop.matches) heading.current?.focus();
    if (canManage && !read) mark({ receipt, change: { read: true } });
  }, [canManage, mark, read, receipt]);

  return (
    <article>
      <header className="flex flex-wrap items-start gap-x-6 gap-y-4 pt-2 lg:pt-4 xl:flex-nowrap">
        <div className="min-w-0 flex-1 basis-full xl:basis-auto">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-xl wrap-anywhere outline-none lg:text-2xl"
          >
            {contact ?? formName}
          </h1>
          <p className="text-muted mt-1">{formatMoment(submittedAt, clock)}</p>
        </div>
        <div className="flex items-center gap-1">
          {contact && (
            <a
              href={`mailto:${encodeURIComponent(contact)}?subject=${encodeURIComponent(
                t("inbox.replySubject", { form: formName, receipt }),
              )}`}
              className={buttonClass({ variant: "primary" })}
            >
              <Reply aria-hidden />
              {t("inbox.reply")}
            </a>
          )}
          {canManage && <Marks submission={submission} />}
        </div>
      </header>

      <div className="mt-6 grid gap-3 empty:hidden">
        {notification?.status === "failed" && (
          <FailedDelivery
            receipt={receipt}
            channel="notification"
            title={t("inbox.notification.failedTitle")}
            delivery={notification}
          />
        )}
        {webhook?.status === "failed" && (
          <FailedDelivery
            receipt={receipt}
            channel="webhook"
            title={
              form?.webhook
                ? t("inbox.webhook.failedTitleTo", { destination: form.webhook })
                : t("inbox.webhook.failedTitle")
            }
            delivery={webhook}
          />
        )}
      </div>

      {foreign && languages.size > 1 && language !== undefined && (
        <div className="mt-6 sm:max-w-72">
          <Segments
            label={t("inbox.questionLanguage")}
            value={language}
            onChange={setChosen}
            options={Array.from(languages, (name) => ({
              value: name,
              label: capitalize(languageName(name)),
            }))}
          />
        </div>
      )}

      <div lang={language} className="mt-8 grid gap-10">
        {steps.map((step, index) => (
          <section key={index}>
            {step.title && <h2 className="mb-4 text-lg">{step.title}</h2>}
            <dl className="grid gap-6">
              {step.questions.map((question) => (
                <div key={question.id}>
                  <dt className="text-muted text-pretty">{question.label}</dt>
                  <dd className="mt-1 text-base wrap-anywhere whitespace-pre-wrap">
                    <AnswerText submission={submission} question={question} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <Unasked
        title={t("inbox.hidden")}
        help={t("inbox.hiddenHelp")}
        questions={hidden}
        language={language}
      />
      <Unasked
        title={t("inbox.notAsked")}
        help={t("inbox.notAskedHelp")}
        questions={added}
        language={language}
      />

      <dl className="border-line mt-10 grid gap-x-6 gap-y-1 border-t pt-5 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Fact label={t("inbox.formRevision")}>
          {t("inbox.revision", { form: formName, revision: submission.revision })}
        </Fact>
        {submission.locale && (
          <Fact label={t("inbox.language")}>{capitalize(languageName(submission.locale))}</Fact>
        )}
        {notification && notification.status !== "failed" && (
          <Fact label={t("inbox.notification.label")}>
            <DeliveryStatus
              channel="notification"
              delivery={notification}
              destination={form?.notification}
            />
          </Fact>
        )}
        {webhook && webhook.status !== "failed" && (
          <Fact label={t("inbox.webhook.label")}>
            <DeliveryStatus channel="webhook" delivery={webhook} destination={form?.webhook} />
          </Fact>
        )}
        <Fact label={t("inbox.reference")}>
          <span className="wrap-anywhere">{receipt}</span>
          <CopyButton text={receipt} label={t("inbox.copyReference")} />
        </Fact>
      </dl>
      {can(session, "forms.inbox.delete") && <DeleteRequest submission={submission} />}
    </article>
  );
}

interface AnswerTextProps {
  submission: SubmissionDetail;
  question: Question;
}

function AnswerText({ submission, question }: AnswerTextProps) {
  const { t, i18n } = useTranslation();
  const locale = useLocale();
  const attachment = Object.hasOwn(submission.attachments, question.id)
    ? submission.attachments[question.id]
    : undefined;
  if (attachment) {
    return (
      <Attachment
        url={api.moduleUrl("forms", "attachment", {
          receipt: submission.receipt,
          question: question.id,
        })}
        {...attachment}
      />
    );
  }
  const answer = Object.hasOwn(submission.answers, question.id)
    ? submission.answers[question.id]
    : undefined;
  if (answer === undefined || answer === "" || (Array.isArray(answer) && !answer.length)) {
    return (
      <span lang={i18n.language} className="text-muted italic">
        {t("inbox.noAnswer")}
      </span>
    );
  }
  if (answer === true || answer === false) {
    return <span lang={i18n.language}>{t(answer ? "common.yes" : "common.no")}</span>;
  }
  if (Array.isArray(answer)) {
    return (
      <ul className="grid gap-0.5">
        {answer.map((value) => (
          <li key={value}>{formatAnswer(value, question, locale, "full")}</li>
        ))}
      </ul>
    );
  }
  const text = formatAnswer(answer, question, locale, "full");
  const link = linkFor(question, text);
  if (!link) return text;
  return (
    <a
      {...link}
      className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink underline underline-offset-4"
    >
      {text}
    </a>
  );
}

type AttachmentProps = SubmissionDetail["attachments"][string] & { url: string };

function Attachment({ url, filename, type, size }: AttachmentProps) {
  const { t, i18n } = useTranslation();
  const locale = useLocale();
  return (
    <a
      href={url}
      download={filename}
      lang={i18n.language}
      className="ring-control/50 hover:bg-mist hover:ring-control group inline-flex max-w-full items-center gap-3 rounded-lg px-3.5 py-2.5 ring-1 transition-colors duration-150 ring-inset"
    >
      <span className="min-w-0">
        <span className="block font-medium wrap-anywhere">{filename}</span>
        <span className="text-muted block text-sm">
          {fileTypeNames[type]}, {formatBytes(size, locale)}
        </span>
      </span>
      <Download
        aria-label={t("inbox.download")}
        className="text-muted group-hover:text-ink size-4 shrink-0"
      />
    </a>
  );
}

function linkFor({ control }: Question, text: string) {
  if (isEmail(text)) return { href: `mailto:${encodeURIComponent(text)}` };
  if (control === "phone") return { href: `tel:${text.replaceAll(/[^+\d]/g, "")}` };
  // Forms only accepts web addresses here. The visitor chose the page, so it learns nothing of Studio.
  if (control === "url") return { href: text, target: "_blank", rel: "noopener noreferrer" };
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted pt-1.5">{label}</dt>
      <dd className="flex min-h-8 items-center gap-1">{children}</dd>
    </>
  );
}

function Marks({ submission: { receipt, read, archived } }: { submission: SubmissionDetail }) {
  const { t } = useTranslation();
  const { search } = useInboxFilters();
  const mark = useMark();
  const openNext = useOpenNext(receipt);

  function setArchived(next: boolean) {
    const toast = toasts.add({
      title: t(next ? "inbox.archivedToast" : "inbox.restoredToast"),
      actionProps: {
        children: t("common.undo"),
        onClick: () => {
          mark.mutate({ receipt, change: { archived: !next } });
          toasts.close(toast);
        },
      },
    });
    // Opening the next request unmounts this one, which drops a callback passed to `mutate`.
    mark.mutateAsync({ receipt, change: { archived: next } }).catch(() => toasts.close(toast));
    if (search.status !== "all") openNext().catch(reportError);
  }

  return (
    <>
      <IconButton
        label={t(read ? "inbox.markUnread" : "inbox.markRead")}
        onClick={() => mark.mutate({ receipt, change: { read: !read } })}
      >
        {read ? <Mail aria-hidden /> : <MailOpen aria-hidden />}
      </IconButton>
      <IconButton
        label={t(archived ? "inbox.restore" : "inbox.archive")}
        onClick={() => setArchived(!archived)}
      >
        {archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
      </IconButton>
    </>
  );
}

type Delivery = NonNullable<SubmissionDetail["notification"]>;

interface DeliveryStatusProps {
  channel: Channel;
  delivery: Delivery;
  destination: string | null | undefined;
}

function DeliveryStatus({ channel, delivery, destination }: DeliveryStatusProps) {
  const { t } = useTranslation();
  if (delivery.status === "pending" && delivery.error)
    return (
      <div className="min-w-0 py-1.5">
        <p>{t("inbox.retrying")}</p>
        <DeliveryReason channel={channel} error={delivery.error} />
      </div>
    );
  if (delivery.status === "pending") return t("inbox.pending");
  return destination
    ? t(`inbox.${channel}.sent`, { destination })
    : t(`inbox.${channel}.sentPlain`);
}

function DeliveryReason({ channel, error }: { channel: Channel; error: string }) {
  const { t } = useTranslation();
  return (
    <p className="text-muted mt-2 wrap-anywhere">
      {t(`inbox.${channel}.failedReason`)}
      <br />
      {error}
    </p>
  );
}

interface FailedDeliveryProps {
  receipt: string;
  channel: Channel;
  title: string;
  delivery: Delivery;
}

function FailedDelivery({ receipt, channel, title, delivery }: FailedDeliveryProps) {
  const { t } = useTranslation();
  const session = useSession();
  const retry = useRetryDelivery(receipt, channel);
  const titleId = useId();
  return (
    <section className="bg-beak-wash flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h2 id={titleId} className="text-beak-ink text-sm wrap-anywhere">
          {title}
        </h2>
        <p className="mt-1 text-pretty">{t("inbox.failedHelp", { count: delivery.attempts })}</p>
        {delivery.error && <DeliveryReason channel={channel} error={delivery.error} />}
      </div>
      {can(session, "forms.inbox.manage") && (
        <Button
          icon={<RotateCw aria-hidden />}
          pending={retry.isPending}
          aria-describedby={titleId}
          onClick={() => retry.mutate()}
        >
          {t("inbox.resend")}
        </Button>
      )}
    </section>
  );
}

interface UnaskedProps {
  title: string;
  help: string;
  questions: readonly Question[];
  language: string | undefined;
}

/** Explains why a question has no answer when the visitor never saw it. */
function Unasked({ title, help, questions, language }: UnaskedProps) {
  if (!questions.length) return null;
  return (
    <section className="border-line mt-10 border-t pt-5">
      <h2 className="text-sm">{title}</h2>
      <p className="text-muted mt-0.5 text-pretty">{help}</p>
      <ul lang={language} className="mt-3 grid gap-1.5">
        {questions.map(({ id, label }) => (
          <li key={id} className="text-pretty">
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}
