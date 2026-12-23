import type { JobsReport } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { once } from "../attempts.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Alert, Empty } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { timeZoneName } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { jobsKey } from "./data.ts";
import { fieldLabel } from "./details.ts";
import { Fact, Technical } from "./technical.tsx";
import { formatClock, readTimetable, sameClock, weekdayName, type Timetable } from "./timetable.ts";

type Schedule = JobsReport["schedules"][number];

export function Schedules({ schedules }: Pick<JobsReport, "schedules">) {
  const { t } = useTranslation();
  if (!schedules.length) {
    return (
      <Empty title={t("activity.jobs.noSchedules")} help={t("activity.jobs.noSchedulesHelp")} />
    );
  }
  return (
    <section aria-label={t("activity.jobs.schedules")} className="mt-4 px-5 lg:px-8">
      <ul>
        {schedules.map((schedule) => (
          <ScheduleRow key={schedule.name} schedule={schedule} />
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
function ScheduleRow({ schedule }: { schedule: Schedule }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const describe = useTimetableText();
  const [running, setRunning] = useState(false);
  const { name, cron, timezone, nextAt } = schedule;
  const timetable = readTimetable(cron);
  const inZone = (options: Intl.DateTimeFormatOptions, zone: string | undefined = timezone) =>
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
        <h2 className="text-base wrap-anywhere">{fieldLabel(name)}</h2>
        <p className="mt-0.5">{describe(timetable)}</p>
        <p className="text-muted first-letter:uppercase">
          {timeZoneName(locale, timezone)}
          {nextAt !== null && !sameClock(nextAt, timezone) && (
            <>, {t("activity.jobs.local", { time: localTime(nextAt, timezone, locale) })}</>
          )}
        </p>
        {nextAt === null && (
          <p className="text-muted mt-1 text-pretty">{t("activity.jobs.preview")}</p>
        )}
        {timetable.kind === "weekly" && <Week days={timetable.days} />}
        <div className="mt-2">
          <Technical>
            <Fact label={t("activity.jobs.cron")}>{cron}</Fact>
            <Fact label={t("activity.jobs.timezone")}>{timezone}</Fact>
          </Technical>
        </div>
      </div>
      <div className="max-sm:col-start-2">
        <Button onClick={() => setRunning(true)}>{t("activity.jobs.run")}</Button>
      </div>
      {running && (
        <RunDialog
          name={name}
          next={
            nextAt === null
              ? undefined
              : `${inZone({ dateStyle: "long", timeStyle: "short" })}, ${timeZoneName(locale, timezone)}`
          }
          onClose={() => setRunning(false)}
        />
      )}
    </li>
  );
}

/** Adds the day only when it differs from the day in the schedule's own time zone. */
function localTime(time: number, timeZone: string, locale: string) {
  const date = new Date(time);
  const sameDay = date.toLocaleDateString("en") === date.toLocaleDateString("en", { timeZone });
  return date.toLocaleString(locale, {
    hour: "numeric",
    minute: "2-digit",
    weekday: sameDay ? undefined : "long",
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
  name: string;
  next: string | undefined;
  onClose: () => void;
}

function RunDialog({ name, next, onClose }: RunDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const job = fieldLabel(name);
  const run = useMutation({
    mutationFn: async () => {
      const { triggered } = await once("run-job", name, (input, key) =>
        api.jobs.trigger(input, key),
      );
      if (triggered) return "started";
      // The Runtime gives the same answer for a repeated key and for a job that has gone.
      const { schedules } = await api.jobs.list();
      return schedules.some((schedule) => schedule.name === name) ? "repeated" : "gone";
    },
    onSuccess: (outcome) => {
      if (outcome === "gone") return;
      toasts.add(
        outcome === "started"
          ? { title: t("activity.jobs.started", { job }) }
          : { title: t("activity.jobs.repeated"), description: t("activity.jobs.repeatedHelp") },
      );
      onClose();
    },
    onSettled: () => client.invalidateQueries({ queryKey: jobsKey }),
  });
  return (
    <Dialog
      open
      modal="alert"
      title={t("activity.jobs.runTitle", { job })}
      description={t("activity.jobs.runHelp")}
      onClose={onClose}
    >
      {next && <p className="mt-3 text-pretty">{t("activity.jobs.runKeeps", { when: next })}</p>}
      {(run.error || run.data === "gone") && (
        <div className="mt-4">
          <Alert>
            {run.error
              ? `${describeError(t, run.error)} ${t("activity.jobs.safeRepeat")}`
              : t("activity.jobs.gone")}
          </Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          pending={run.isPending}
          disabled={run.data === "gone"}
          onClick={() => run.mutate()}
        >
          {t("activity.jobs.run")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
