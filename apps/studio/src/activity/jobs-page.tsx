import type { DeliveryInfo } from "@pakshi/staff";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { Mark, type Tone } from "../components/mark.tsx";
import { Select } from "../components/select.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { formatDay, formatMoment, formatTime, isPast } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { jobsKey, jobsPageSize, jobsQuery, type DeliveryStatus } from "./data.ts";
import { fieldLabel } from "./details.ts";
import { Schedules } from "./schedules.tsx";
import { SectionPicker } from "./section-picker.tsx";
import { Fact, Technical } from "./technical.tsx";

const route = getRouteApi("/activity/jobs");
const statuses: readonly DeliveryStatus[] = ["pending", "failed", "paused", "sent"];

export function JobsPage() {
  const { t } = useTranslation();
  const jobs = useInfiniteQuery(jobsQuery(undefined));
  const title = t("activity.sections.jobs");
  const report = jobs.data?.pages[0];

  return (
    <div className="h-full overflow-y-auto">
      <title>{title}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid gap-4 px-5 lg:px-8">
          <h1 className="flex min-h-10 items-center text-xl lg:min-h-9">{title}</h1>
          <SectionPicker section="jobs" />
        </header>
        {report ? (
          <>
            <Schedules schedules={report.schedules} />
            <History />
          </>
        ) : jobs.isError ? (
          <LoadFailed error={jobs.error} retry={() => jobs.refetch()} />
        ) : (
          <Loading rows={6} />
        )}
      </div>
    </div>
  );
}

function History() {
  const { t } = useTranslation();
  const { status } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 lg:px-8">
        <h2 className="text-lg">{t("activity.jobs.history")}</h2>
        <div className="w-full sm:w-52">
          <Select
            aria-label={t("activity.jobs.show")}
            value={status ?? ""}
            onChange={({ target }) => {
              const next = statuses.find((name) => name === target.value);
              navigate({ search: { status: next } }).catch(reportError);
            }}
          >
            <option value="">{t("activity.jobs.all")}</option>
            {statuses.map((name) => (
              <option key={name} value={name}>
                {t(`activity.jobs.status.${name}`)}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {status !== "failed" && <Failures />}
      <Deliveries key={status} status={status} />
    </section>
  );
}

/** An old failure can sit far below the recent runs, so it is announced above them. */
function Failures() {
  const { t } = useTranslation();
  const { data } = useInfiniteQuery(jobsQuery("failed"));
  const count = data?.pages[0]?.deliveries.length;
  if (!count) return null;
  return (
    <section className="bg-danger-wash mx-5 mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl p-4 lg:mx-8">
      <div className="min-w-0 flex-1 basis-60">
        <h3 className="text-danger text-sm">
          {count === jobsPageSize
            ? t("activity.jobs.failuresMany", { count: jobsPageSize })
            : t("activity.jobs.failures", { count })}
        </h3>
        <p className="mt-1 text-pretty">{t("activity.jobs.failuresHelp")}</p>
      </div>
      <Link to="/activity/jobs" search={{ status: "failed" }} className={buttonClass()}>
        {t("activity.jobs.showFailed")}
      </Link>
    </section>
  );
}

function Deliveries({ status }: { status: DeliveryStatus | undefined }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const jobs = useInfiniteQuery(jobsQuery(status));
  const deliveries = jobs.data?.pages.flatMap((page) => page.deliveries);
  if (!deliveries) {
    if (!jobs.isError) return <Loading rows={4} />;
    return <LoadFailed error={jobs.error} retry={() => jobs.refetch()} />;
  }
  if (!deliveries.length) {
    if (!status)
      return <Empty title={t("activity.jobs.none")} help={t("activity.jobs.noneHelp")} />;
    return (
      <Empty title={t("activity.jobs.noneFiltered")}>
        <Link to="/activity/jobs" className={buttonClass()}>
          {t("activity.jobs.showAll")}
        </Link>
      </Empty>
    );
  }
  const days = Map.groupBy(deliveries, ({ createdAt }) =>
    createdAt === null ? t("activity.earlier") : formatDay(createdAt, t, locale),
  );
  return (
    <div className="mt-2 px-5 lg:px-8">
      {Array.from(days, ([day, runs]) => (
        <section key={day}>
          <h3 className="text-muted pt-4 text-sm first-letter:uppercase">{day}</h3>
          <ul>
            {runs.map((run) => (
              <DeliveryRow key={run.deliveryId} run={run} />
            ))}
          </ul>
        </section>
      ))}
      {jobs.hasNextPage && (
        <div className="pt-4">
          <Button
            pending={jobs.isFetchingNextPage}
            onClick={() => {
              jobs.fetchNextPage().catch(reportError);
            }}
          >
            {t("activity.jobs.more")}
          </Button>
        </div>
      )}
    </div>
  );
}

const tones: Record<DeliveryStatus, Tone> = {
  pending: "attention",
  paused: "off",
  failed: "bad",
  sent: "good",
};

const reasons = {
  "Handler failed": "handler",
  "Handler timed out": "timeout",
  "Invalid event payload": "payload",
  "Provider did not reply": "reply",
} as const;

function useProgressText() {
  const { t } = useTranslation();
  const locale = useLocale();
  return (run: DeliveryInfo) => {
    function reason(error: string) {
      const known = Object.entries(reasons).find(([message]) => message === error)?.[1];
      return known ? t(`activity.jobs.reason.${known}`) : error;
    }
    switch (run.status) {
      case "sent":
        return undefined;
      case "paused":
        return t("activity.jobs.paused");
      case "failed":
        return t("activity.jobs.failedAfter", { reason: reason(run.error), count: run.attempts });
      case "pending":
        if (run.error === null)
          return t(run.attempts ? "activity.jobs.running" : "activity.jobs.starting");
        if (isPast(run.dueAt)) return t("activity.jobs.retrySoon", { reason: reason(run.error) });
        return t("activity.jobs.nextTry", {
          reason: reason(run.error),
          time: formatTime(run.dueAt, locale),
        });
    }
  };
}

function DeliveryRow({ run }: { run: DeliveryInfo }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const client = useQueryClient();
  const progressText = useProgressText();
  const heading = useRef<HTMLHeadingElement>(null);
  const { deliveryId, handler, version, status, manual, createdAt, attempts, error } = run;
  const scheduled = handler.startsWith("schedule:");
  const job = scheduled ? fieldLabel(handler.slice("schedule:".length)) : t("activity.jobs.paid");
  const progress = progressText(run);
  const retry = useMutation({
    mutationFn: () => api.jobs.retry(deliveryId),
    // The button goes once the run starts again, so focus moves to the row first.
    onSuccess: ({ retried }) => {
      heading.current?.focus();
      toasts.add(
        retried
          ? { title: t("activity.jobs.retried") }
          : {
              title: t("activity.jobs.alreadyRetried"),
              description: t("activity.jobs.alreadyRetriedHelp"),
            },
      );
    },
    onError: (failure) =>
      toasts.add({
        type: "error",
        title: t("activity.jobs.retryFailed"),
        description: describeError(t, failure),
      }),
    onSettled: () => client.invalidateQueries({ queryKey: jobsKey }),
  });

  return (
    <li className="border-line border-b py-3.5 last:border-b-0">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h4
            ref={heading}
            tabIndex={-1}
            className="text-base font-medium wrap-anywhere outline-none"
          >
            {job}
          </h4>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3">
            <Mark tone={tones[status]}>
              {status === "pending" && error
                ? t("activity.jobs.retrying")
                : t(`activity.jobs.status.${status}`)}
            </Mark>
            <span className="text-muted">
              {createdAt !== null && (
                <>
                  <time
                    dateTime={new Date(createdAt).toISOString()}
                    title={formatMoment(createdAt, locale)}
                    className="tabular-nums"
                  >
                    {formatTime(createdAt, locale)}
                  </time>
                  {", "}
                </>
              )}
              {t(startedBy(scheduled, manual))}
            </span>
          </p>
          {progress && <p className="mt-1.5 text-pretty">{progress}</p>}
        </div>
        {status === "failed" && (
          <Button
            icon={<RotateCw aria-hidden />}
            aria-label={t("activity.jobs.retryName", { job })}
            pending={retry.isPending}
            onClick={() => retry.mutate()}
          >
            {t("activity.jobs.retry")}
          </Button>
        )}
      </div>
      <Technical>
        <Fact
          label={t("activity.jobs.deliveryId")}
          copy={{ text: deliveryId, label: t("activity.copyId") }}
        >
          {deliveryId}
        </Fact>
        <Fact label={t("activity.jobs.handler")}>
          {handler} v{version}
        </Fact>
        <Fact label={t("activity.jobs.attempts")}>{attempts}</Fact>
        {error && <Fact label={t("activity.jobs.error")}>{error}</Fact>}
      </Technical>
    </li>
  );
}

function startedBy(scheduled: boolean, manual: boolean) {
  if (!scheduled) return "activity.jobs.onPayment";
  return manual ? "activity.jobs.byHand" : "activity.jobs.onSchedule";
}
