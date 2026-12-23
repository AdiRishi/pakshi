import type { FormSummary, SubmissionDetail } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Archive, ArchiveRestore, ArrowLeft, Mail, MailOpen, Reply, RotateCw } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { can, formsQuery, submissionQuery } from "../api.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { displayName, formatAnswer, formatMoment, isEmail } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { useInbox, useMark, useRetryNotification } from "./inbox-data.ts";
import { contactOf } from "./summary.ts";

const desktop = matchMedia("(min-width: 64rem)");

export function SubmissionPage() {
  const { t } = useTranslation();
  const { receipt } = useParams({ from: "/inbox/$receipt" });
  const { search } = useInbox();
  const submission = useQuery(submissionQuery(receipt));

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
      {submission.data ? (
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
  const { t } = useTranslation();
  const locale = useLocale();
  const session = useSession();
  const { data: forms = [] } = useQuery(formsQuery);
  const { mutate: mark } = useMark();
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  const { receipt, answers, questions, notification, read, submittedAt } = submission;
  const canManage = can(session, "inbox.manage");
  const form = forms.find(({ id }) => id === submission.form);
  const formName = displayName(submission.form);
  const contact = contactOf(answers);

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
          <p className="text-muted mt-1">{formatMoment(submittedAt, locale)}</p>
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

      {notification?.status === "failed" && <FailedNotification submission={submission} />}

      <dl className="mt-8 grid gap-6">
        {questions.map(({ id, label, control }) => {
          const answer = answers[id];
          return (
            <div key={id}>
              <dt className="text-muted text-pretty">{label}</dt>
              <dd className="mt-1 text-base wrap-anywhere whitespace-pre-wrap">
                {answer === undefined || answer === "" ? (
                  <span className="text-muted italic">{t("inbox.noAnswer")}</span>
                ) : (
                  <Answer text={formatAnswer(answer, control, locale, "full")} />
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <NeverAsked submission={submission} form={form} />

      <dl className="border-line mt-10 grid gap-x-6 gap-y-1 border-t pt-5 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Fact label={t("inbox.formRevision")}>
          {t("inbox.revision", { form: formName, revision: submission.revision })}
        </Fact>
        {notification && notification.status !== "failed" && (
          <Fact label={t("inbox.notification")}>
            {notification.status === "pending"
              ? t("inbox.pending")
              : form?.notification
                ? t("inbox.sent", { destination: form.notification })
                : t("inbox.sentPlain")}
          </Fact>
        )}
        <Fact label={t("inbox.reference")}>
          <span className="wrap-anywhere">{receipt}</span>
          <CopyButton text={receipt} label={t("inbox.copyReference")} />
        </Fact>
      </dl>
    </article>
  );
}

function Answer({ text }: { text: string }) {
  if (!isEmail(text)) return text;
  return (
    <a
      href={`mailto:${encodeURIComponent(text)}`}
      className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink underline underline-offset-4"
    >
      {text}
    </a>
  );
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
  const { items = [], search } = useInbox();
  const mark = useMark();
  const navigate = useNavigate();

  function setArchived(next: boolean) {
    const index = items.findIndex((item) => item.receipt === receipt);
    const following = items[index + 1] ?? items[index - 1];
    mark.mutate({ receipt, change: { archived: next } });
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
    if (search.status === "all") return;
    const destination =
      following && desktop.matches
        ? navigate({ to: "/inbox/$receipt", params: { receipt: following.receipt }, search })
        : navigate({ to: "/inbox", search });
    destination.catch(reportError);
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

function FailedNotification({ submission }: { submission: SubmissionDetail }) {
  const { t } = useTranslation();
  const session = useSession();
  const retry = useRetryNotification(submission.receipt);
  const { notification } = submission;
  if (!notification) return null;
  return (
    <section className="bg-beak-wash mt-6 flex flex-wrap items-start gap-x-6 gap-y-3 rounded-xl p-4">
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-beak-ink text-sm">{t("inbox.failedTitle")}</h2>
        <p className="mt-1 text-pretty">
          {t("inbox.failedHelp", { count: notification.attempts })}
        </p>
        {notification.error && (
          <p className="text-muted mt-2 wrap-anywhere">
            {t("inbox.failedReason")}
            <br />
            {notification.error}
          </p>
        )}
      </div>
      {can(session, "inbox.manage") && (
        <Button
          icon={<RotateCw aria-hidden />}
          pending={retry.isPending}
          onClick={() => retry.mutate()}
        >
          {t("inbox.resend")}
        </Button>
      )}
    </section>
  );
}

interface NeverAskedProps {
  submission: SubmissionDetail;
  form: FormSummary | undefined;
}

function NeverAsked({ submission, form }: NeverAskedProps) {
  const { t } = useTranslation();
  const asked = new Set(submission.questions.map(({ id }) => id));
  const missing = form?.questions.filter(({ id }) => !asked.has(id)) ?? [];
  if (!missing.length) return null;
  return (
    <section className="border-line mt-10 border-t pt-5">
      <h2 className="text-sm">{t("inbox.notAsked")}</h2>
      <p className="text-muted mt-0.5 text-pretty">{t("inbox.notAskedHelp")}</p>
      <ul className="mt-3 grid gap-1.5">
        {missing.map(({ id, label }) => (
          <li key={id} className="text-pretty">
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}
