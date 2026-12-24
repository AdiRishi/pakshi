import type { JobSchedule } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { dayOf, sameClock, useClock, type Clock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Alert, Empty } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { timeZoneName } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { jobsKey } from "./data.ts";
import { jobLabel } from "./details.ts";
import { Fact, Technical } from "./technical.tsx";
import { formatClock, readTimetable, weekdayName, type Timetable } from "./timetable.ts";

export function Schedules({ schedules }: { schedules: readonly JobSchedule[] }) {
  const { t } = useTranslation();
  if (!schedules.length) {
    return (
      <Empty title={t("activity.jobs.noSchedules")} help={t("activity.jobs.noSchedulesHelp")} />
    );
  }
  return (
    <section className="mt-10 px-5 lg:px-8">
      <h2 className="text-lg">{t("activity.jobs.schedules")}</h2>
      <ul className="mt-2">
        {schedules.map((schedule) => (
          <ScheduleRow key={`${schedule.module}.${schedule.name}`} schedule={schedule} />
        ))}
      </ul>
    </section>
  );
}

function useTimetableText() {
  const { t } = useTranslation();
  const locale = useLocale();
  function week(days: readonly number[]) {
    if (days.length === 7) return t("activity.jobs.every");
    if (days.join() === "1,2,3,4,5") return t("activity.jobs.weekdays");
    const names = mondayFirst(days).map((day) => weekdayName(day, locale, "long"));
    return t("activity.jobs.weekly", {
      days: new Intl.ListFormat(locale, { type: "conjunction" }).format(names),
    });
  }
  return (timetable: Timetable) => {
    if (timetable.kind === "custom") return t("activity.jobs.custom");
    const days =
      timetable.kind === "monthly"
        ? t("activity.jobs.monthly", { date: timetable.date })
        : week(timetable.days);
    if (!timetable.at) return t("activity.jobs.several", { days });
    return t("activity.jobs.at", { days, time: formatClock(timetable.at, locale) });
  };
}

const mondayFirst = (days: readonly number[]) =>
  days.toSorted((a, b) => ((a + 6) % 7) - ((b + 6) % 7));

/** The next departure on the left, as on a ferry board, and the days it runs below the name. */
function ScheduleRow({ schedule }: { schedule: JobSchedule }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { locale } = clock;
  const describe = useTimetableText();
  const [running, setRunning] = useState(false);
  const session = useSession();
  const { cron, timeZone } = schedule;
  const nextAt = schedule.nextAt === null ? null : Date.parse(schedule.nextAt);
  const timetable = readTimetable(cron);
  const inZone = (options: Intl.DateTimeFormatOptions, zone: string | undefined = timeZone) =>
    nextAt === null ? "" : new Date(nextAt).toLocaleString(locale, { ...options, timeZone: zone });
  const day = { weekday: "short", day: "numeric", month: "short" } as const;

  return (
    <li className="border-line grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-4 border-b py-5 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto] lg:gap-x-6">
      <p>
        {nextAt === null ? (
          <span className="text-muted text-xl font-semibold">{t("activity.jobs.noNext")}</span>
        ) : (
          <time dateTime={new Date(nextAt).toISOString()}>
            <span className="sr-only">{t("activity.jobs.next")}: </span>
            <span className="block text-xl font-semibold tracking-tight whitespace-nowrap tabular-nums sm:text-2xl">
              {inZone({ timeStyle: "short" })}
            </span>
            <span className="text-muted block first-letter:uppercase">{inZone(day)}</span>
          </time>
        )}
      </p>
      <div className="min-w-0">
        <h2 className="text-base wrap-anywhere">{jobLabel(schedule)}</h2>
        <p className="mt-0.5">{describe(timetable)}</p>
        <p className="text-muted first-letter:uppercase">
          {timeZoneName(locale, timeZone)}
          {nextAt !== null && !sameClock([nextAt], timeZone, clock.timeZone) && (
            <>
              ,{" "}
              {t(clock.timeZone === undefined ? "activity.jobs.local" : "activity.jobs.atSite", {
                time: readOn(clock, nextAt, timeZone),
                zone: timeZoneName(locale, clock.timeZone),
              })}
            </>
          )}
        </p>
        {nextAt === null && (
          <p className="text-muted mt-1 text-pretty">{t("activity.jobs.preview")}</p>
        )}
        {timetable.kind === "weekly" && <Week days={timetable.days} />}
        <div className="mt-2">
          <Technical>
            <Fact label={t("activity.jobs.cron")}>{cron}</Fact>
            <Fact label={t("activity.jobs.timeZone")}>{timeZone}</Fact>
          </Technical>
        </div>
      </div>
      <div className="max-sm:col-start-2">
        {can(session, "jobs.manage") && (
          <Button onClick={() => setRunning(true)}>{t("activity.jobs.run")}</Button>
        )}
      </div>
      {running && (
        <RunDialog
          schedule={schedule}
          next={
            nextAt === null
              ? undefined
              : `${inZone({ dateStyle: "long", timeStyle: "short" })}, ${timeZoneName(locale, timeZone)}`
          }
          onClose={() => setRunning(false)}
        />
      )}
    </li>
  );
}

/** Adds the day only when it differs from the day in the schedule's own time zone. */
function readOn({ locale, timeZone }: Clock, time: number, scheduled: string) {
  return new Date(time).toLocaleString(locale, {
    hour: "numeric",
    minute: "2-digit",
    weekday: dayOf(time, timeZone) === dayOf(time, scheduled) ? undefined : "long",
    timeZone,
  });
}

function Week({ days }: { days: readonly number[] }) {
  const locale = useLocale();
  return (
    <span aria-hidden className="mt-3 flex gap-1">
      {mondayFirst([0, 1, 2, 3, 4, 5, 6]).map((day) => (
        <span
          key={day}
          className={clsx(
            "grid size-6 place-items-center rounded-full text-xs",
            days.includes(day) ? "bg-river text-mint font-semibold" : "text-muted bg-mist",
          )}
        >
          {weekdayName(day, locale, "narrow")}
        </span>
      ))}
    </span>
  );
}

interface RunDialogProps {
  schedule: JobSchedule;
  next: string | undefined;
  onClose: () => void;
}

function RunDialog({ schedule, next, onClose }: RunDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const job = jobLabel(schedule);
  const { module, name } = schedule;
  const run = useMutation({
    mutationFn: () =>
      once("run-job", { module, name }, (input, id) => api.jobs("run", { ...input, id })),
    onSuccess: ({ started }) => {
      if (!started) return;
      toasts.add({ title: t("activity.jobs.started", { job }) });
      onClose();
    },
    onSettled: () => client.invalidateQueries({ queryKey: jobsKey }),
  });
  const gone = run.data?.started === false;
  return (
    <Dialog
      open
      modal="alert"
      title={t("activity.jobs.runTitle", { job })}
      description={t("activity.jobs.runHelp")}
      onClose={onClose}
    >
      {next && <p className="mt-3 text-pretty">{t("activity.jobs.runKeeps", { when: next })}</p>}
      {(run.error || gone) && (
        <div className="mt-4">
          <Alert>{run.error ? describeError(t, run.error) : t("activity.jobs.gone")}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          pending={run.isPending}
          disabled={gone}
          onClick={() => run.mutate()}
        >
          {t("activity.jobs.run")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
