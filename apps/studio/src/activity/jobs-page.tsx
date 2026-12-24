import type { JobFailure } from "@pakshi/staff";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError, refreshList } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { Mark } from "../components/mark.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { TimeZoneNote } from "../components/time-zone-note.tsx";
import { toasts } from "../components/toasts.tsx";
import { formatMoment } from "../format.ts";
import { useSession } from "../session.ts";
import { SectionPicker } from "../shell/section-picker.tsx";
import { healthQuery, jobsKey, jobsQuery } from "./data.ts";
import { jobLabel } from "./details.ts";
import { DismissJob } from "./dismiss-job.tsx";
import { Health } from "./health.tsx";
import { Schedules } from "./schedules.tsx";
import { Fact, Technical } from "./technical.tsx";

export function JobsPage() {
  const { t } = useTranslation();
  const jobs = useInfiniteQuery(jobsQuery);
  const title = t("activity.sections.jobs");
  const [latest] = jobs.data?.pages ?? [];
  const failures = jobs.data?.pages.flatMap((page) => page.failures) ?? [];

  return (
    <div className="h-full overflow-y-auto">
      <title>{title}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid gap-4 px-5 lg:px-8">
          <h1 className="flex min-h-10 items-center text-xl lg:min-h-9">{title}</h1>
          <SectionPicker />
        </header>
        {latest ? (
          <>
            <section className="mt-6">
              <h2 className="px-5 text-lg lg:px-8">{t("activity.jobs.problems")}</h2>
              <Health />
              <TimeZoneNote
                times={failures.map(({ failedAt }) => Date.parse(failedAt))}
                className="text-muted mt-2 px-5 text-sm lg:px-8"
              />
              {failures.length ? (
                <ul className="mt-2 px-5 lg:px-8">
                  {failures.map((failure) => (
                    <Failure key={failure.id} failure={failure} />
                  ))}
                </ul>
              ) : (
                <NoFailures />
              )}
              <LoadMore
                query={jobs}
                label={t("activity.jobs.more")}
                className="px-5 pt-4 lg:px-8"
              />
            </section>
            <Schedules schedules={latest.schedules} />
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

/** Says that all is well only once the modules agree. */
function NoFailures() {
  const { t } = useTranslation();
  const { data } = useQuery(healthQuery);
  if (data?.length !== 0) return null;
  return <Empty title={t("activity.jobs.none")} help={t("activity.jobs.noneHelp")} />;
}

function Failure({ failure }: { failure: JobFailure }) {
  const { t } = useTranslation();
  const clock = useClock();
  const session = useSession();
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const { id, module, name, status, attempts, error, failedAt } = failure;
  const job = jobLabel(failure);
  const retry = useMutation({
    mutationFn: () => api.jobs("retry", { id }),
    // The button goes once the job starts again, so focus moves to the row first.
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
    onError: (problem) =>
      toasts.add({
        type: "error",
        title: t("activity.jobs.retryFailed"),
        description: describeError(t, problem),
      }),
    onSettled: () => refreshList(client, jobsKey),
  });

  return (
    <li className="border-line border-b py-3.5 last:border-b-0">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-base font-medium wrap-anywhere outline-none"
          >
            {job}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3">
            <Mark tone={status === "failed" ? "bad" : "attention"}>
              {t(`activity.jobs.status.${status}`)}
            </Mark>
            <time dateTime={failedAt} className="text-muted tabular-nums">
              {formatMoment(Date.parse(failedAt), clock, "medium")}
            </time>
          </p>
          <p className="mt-1.5 wrap-anywhere">{error}</p>
        </div>
        {status === "failed" && can(session, "jobs.manage") && (
          <div className="flex flex-wrap gap-2">
            <DismissJob failure={failure} job={job} />
            <Button
              icon={<RotateCw aria-hidden />}
              aria-label={t("activity.jobs.retryName", { job })}
              pending={retry.isPending}
              onClick={() => retry.mutate()}
            >
              {t("activity.jobs.retry")}
            </Button>
          </div>
        )}
      </div>
      <Technical>
        <Fact label={t("activity.jobs.id")} copy={{ text: id, label: t("activity.copyId") }}>
          {id}
        </Fact>
        <Fact label={t("activity.jobs.name")}>
          {module}, {name}
        </Fact>
        <Fact label={t("activity.jobs.attempts")}>{attempts}</Fact>
      </Technical>
    </li>
  );
}
