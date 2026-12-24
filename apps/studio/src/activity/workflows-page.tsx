import type { WorkflowReport } from "@pakshi/staff";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Outlet, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { moveRowFocus } from "../components/row-focus.ts";
import { Segments } from "../components/segments.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { TimeZoneNote } from "../components/time-zone-note.tsx";
import { formatMoment, formatRecent } from "../format.ts";
import { SectionPicker } from "../shell/section-picker.tsx";
import { runsQuery } from "./data.ts";
import { fieldLabel } from "./details.ts";
import { RunMark } from "./run-mark.tsx";
import { StartDialog } from "./start-dialog.tsx";

const route = getRouteApi("/activity/workflows");
const states = ["all", "open", "ended"] as const;

export function WorkflowsPage() {
  const { t } = useTranslation();
  const { run: selected } = useParams({ strict: false });
  const { state } = route.useSearch();
  const navigate = route.useNavigate();
  const [starting, setStarting] = useState(false);
  const query = useInfiniteQuery(runsQuery(state));
  const workflows = query.data?.pages[0]?.workflows ?? [];

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] lg:grid-cols-[23rem_minmax(0,1fr)]">
      <title>{t("activity.sections.workflows")}</title>
      <section
        aria-label={t("activity.workflows.list")}
        className={clsx(
          "border-line min-h-0 flex-col lg:flex lg:border-r",
          selected ? "hidden" : "flex",
        )}
      >
        <header className="border-line grid gap-3 border-b p-4 lg:px-5">
          <div className="flex min-h-10 items-center justify-between gap-3 lg:min-h-9">
            <h1 className="text-xl">{t("activity.sections.workflows")}</h1>
            {workflows.length > 0 && (
              <Button variant="primary" onClick={() => setStarting(true)}>
                {t("activity.workflows.startAction")}
              </Button>
            )}
          </div>
          <SectionPicker />
          <Segments
            label={t("activity.workflows.show")}
            value={state ?? "all"}
            onChange={(next) => {
              navigate({ to: ".", search: { state: next === "all" ? undefined : next } }).catch(
                reportError,
              );
            }}
            options={states.map((value) => ({ value, label: t(`activity.workflows.${value}`) }))}
          />
        </header>
        <Runs query={query} selected={selected} />
      </section>
      <div className={clsx("min-h-0 overflow-y-auto", !selected && "hidden lg:block")}>
        {selected ? (
          <Outlet />
        ) : (
          <p className="text-muted grid h-full place-items-center">
            {t("activity.workflows.choose")}
          </p>
        )}
      </div>
      {starting && <StartDialog workflows={workflows} onClose={() => setStarting(false)} />}
    </div>
  );
}

interface RunsProps {
  query: ReturnType<typeof useRunsQuery>;
  selected: string | undefined;
}

function useRunsQuery() {
  return useInfiniteQuery(runsQuery(undefined));
}

function Runs({ query, selected }: RunsProps) {
  const { t } = useTranslation();
  const { state } = route.useSearch();
  const runs = query.data?.pages.flatMap((page) => page.runs);
  if (!runs) {
    if (!query.isError) return <Loading rows={6} />;
    return <LoadFailed error={query.error} retry={() => query.refetch()} />;
  }
  if (!runs.length) {
    if (state) {
      return (
        <Empty
          title={t("activity.workflows.noneFiltered")}
          help={t("activity.workflows.noneFilteredHelp")}
        />
      );
    }
    const startable = query.data?.pages[0]?.workflows.length;
    return (
      <Empty
        title={t("activity.workflows.none")}
        help={t(startable ? "activity.workflows.noneHelp" : "activity.workflows.noneInstalled")}
      />
    );
  }
  return (
    <div data-rows className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-4">
      <TimeZoneNote
        times={runs.flatMap(({ startedAt }) => startedAt ?? [])}
        className="text-muted px-4 pt-3 text-sm lg:px-5"
      />
      <ul className="px-2">
        {runs.map((run) => (
          <li key={run.id}>
            <RunRow run={run} selected={run.id === selected} />
          </li>
        ))}
      </ul>
      <LoadMore query={query} label={t("activity.workflows.more")} className="px-4 pt-3 lg:px-5" />
    </div>
  );
}

function RunRow({ run, selected }: { run: WorkflowReport; selected: boolean }) {
  const clock = useClock();
  const search = route.useSearch();
  const { id, key, name, status, startedAt } = run;
  return (
    <Link
      to="/activity/workflows/$run"
      params={{ run: id }}
      search={search}
      onKeyDown={moveRowFocus}
      aria-current={selected ? "true" : undefined}
      className={clsx(
        "block scroll-my-12 rounded-lg px-2 py-2.5 transition-colors duration-150 lg:px-3",
        selected ? "bg-mint-wash" : "hover:bg-mist",
      )}
    >
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-medium">{key}</span>
        {startedAt !== null && (
          <time
            dateTime={new Date(startedAt).toISOString()}
            title={formatMoment(startedAt, clock)}
            className="text-muted tabular-nums"
          >
            {formatRecent(startedAt, clock)}
          </time>
        )}
      </span>
      <span className="mt-1 flex items-center gap-3">
        <RunMark status={status} />
        <span className="text-muted min-w-0 flex-1 truncate text-right">{fieldLabel(name)}</span>
      </span>
    </Link>
  );
}
