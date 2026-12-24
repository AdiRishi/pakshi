import type { Json, WorkflowDetail } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import clsx from "clsx";
import { ArrowLeft, Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { desktop } from "../inbox/inbox-data.ts";
import { hasEnded, runQuery } from "./data.ts";
import { DecisionDialog } from "./decision-dialog.tsx";
import { DeleteRun } from "./delete-run.tsx";
import { fieldLabel, plainResult } from "./details.ts";
import { Fact, Technical } from "./technical.tsx";

const route = getRouteApi("/activity/workflows/$run");

export function RunPage() {
  const { t } = useTranslation();
  const { run: id } = route.useParams();
  const search = route.useSearch();
  const run = useQuery(runQuery(id));
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pt-3 pb-16 lg:px-10 lg:pt-5">
      <Link
        to="/activity/workflows"
        search={search}
        className="text-muted -ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 lg:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("activity.workflows.back")}
      </Link>
      {run.data ? (
        <Run key={id} run={run.data} />
      ) : run.isError ? (
        <LoadFailed error={run.error} retry={() => run.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </div>
  );
}

function Run({ run }: { run: WorkflowDetail }) {
  const { t } = useTranslation();
  const [deciding, setDeciding] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { id, name, key, status, issue, revision, sdk, output } = run;
  const ended = hasEnded(run);
  useEffect(() => {
    // The list that held the focus is hidden on small screens.
    if (!desktop.matches) heading.current?.focus();
  }, []);
  useEffect(() => {
    // The decision button goes once the run ends, and the dialog has nowhere to return focus.
    if (ended && !deciding && document.activeElement === document.body) heading.current?.focus();
  }, [ended, deciding]);

  return (
    <article>
      <title>{key}</title>
      <header className="flex flex-wrap items-start gap-x-6 gap-y-4 pt-2 lg:pt-4">
        <div className="min-w-0 flex-1 basis-56">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-xl wrap-anywhere outline-none lg:text-2xl"
          >
            {key}
          </h1>
          <p className="text-muted mt-1">{fieldLabel(name)}</p>
        </div>
        {!ended && (
          <Button variant="primary" onClick={() => setDeciding(true)}>
            {t("activity.workflows.decide")}
          </Button>
        )}
      </header>

      {issue && (
        <output className="bg-beak-wash mt-6 block rounded-xl p-4 text-pretty">
          {t(`activity.workflows.issue.${issue}`)}
        </output>
      )}

      <Progress run={run} />
      {status === "complete" && issue !== "output_too_large" && <Result output={output} />}

      <div className="mt-6">
        <Technical>
          <Fact
            label={t("activity.workflows.runId")}
            copy={{ text: id, label: t("activity.copyId") }}
          >
            {id}
          </Fact>
          <Fact
            label={t("activity.workflows.revision")}
            copy={{ text: revision, label: t("activity.copyRevision") }}
          >
            {revision.slice(0, 12)}
          </Fact>
          <Fact label={t("activity.workflows.sdk")}>{sdk}</Fact>
          <Fact label={t("activity.workflows.rawStatus")}>{status}</Fact>
          {output !== undefined && (
            <Fact label={t("activity.workflows.resultJson")}>
              <pre className="font-sans whitespace-pre-wrap">{JSON.stringify(output, null, 2)}</pre>
            </Fact>
          )}
        </Technical>
      </div>
      {ended && <DeleteRun run={run} />}
      {deciding && <DecisionDialog run={run} onClose={() => setDeciding(false)} />}
    </article>
  );
}

/** The stops the run has made, in the style of an order's route. */
function Progress({ run }: { run: WorkflowDetail }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { status, startedAt, signals } = run;
  const ended = hasEnded(run);
  return (
    <section className="mt-8">
      <h2 className="sr-only">{t("activity.workflows.progress")}</h2>
      <ol>
        <Stop done title={t("activity.workflows.startedStep")}>
          {startedAt !== null && formatMoment(startedAt, clock)}
        </Stop>
        {signals.map(({ type, delivered }) => (
          <Stop key={type} done={delivered} title={fieldLabel(type)}>
            {t(delivered ? "activity.workflows.decisionSent" : "activity.workflows.decisionSaved")}
          </Stop>
        ))}
        <Stop
          last
          done={status === "complete"}
          failed={ended && status !== "complete"}
          title={t(`activity.workflows.status.${status}`)}
        >
          {t(`activity.workflows.help.${status}`)}
        </Stop>
      </ol>
    </section>
  );
}

interface StopProps {
  title: string;
  done: boolean;
  failed?: boolean;
  last?: boolean;
  children: ReactNode;
}

function Stop({ title, done, failed = false, last = false, children }: StopProps) {
  return (
    <li aria-current={last ? "step" : undefined} className="flex gap-3.5">
      <span aria-hidden className="flex flex-col items-center">
        <span
          className={clsx(
            "grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-200",
            done
              ? "bg-mint-ink text-white"
              : failed
                ? "bg-danger text-white"
                : "ring-beak ring-[1.5px] ring-inset",
          )}
        >
          {done && <Check strokeWidth={3} className="size-3" />}
          {failed && <span className="h-0.5 w-2 rounded-full bg-current" />}
          {!done && !failed && <span className="bg-beak size-2 rounded-full" />}
        </span>
        {!last && <span className="bg-mint-ink my-1.5 w-0.5 flex-1 rounded-full" />}
      </span>
      <div className={clsx("min-w-0", last ? "-mt-0.5" : "pb-6")}>
        <p className={clsx("wrap-anywhere", last && "text-base font-medium")}>{title}</p>
        <p className="text-muted mt-0.5 max-w-prose text-pretty">{children}</p>
      </div>
    </li>
  );
}

function Result({ output }: { output: Json | undefined }) {
  const { t } = useTranslation();
  const locale = useLocale();
  if (output === undefined || output === null) {
    return <p className="text-muted mt-6">{t("activity.workflows.noResult")}</p>;
  }
  const lines = plainResult(output);
  function read(value: string | number | boolean | null) {
    if (value === null || value === "") return t("activity.workflows.empty");
    if (value === true) return t("common.yes");
    if (value === false) return t("common.no");
    return Number.isFinite(value) ? value.toLocaleString(locale) : value;
  }
  return (
    <section className="mt-8">
      <h2 className="text-base">{t("activity.workflows.result")}</h2>
      {lines ? (
        <dl className="border-line divide-line mt-2 divide-y border-y">
          {lines.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-6 py-3">
              <dt className="text-muted shrink-0">{fieldLabel(name)}</dt>
              <dd className="min-w-0 text-right font-medium wrap-anywhere">{read(value)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <pre className="bg-mist mt-2 overflow-x-auto rounded-xl p-4 font-sans whitespace-pre-wrap">
          {JSON.stringify(output, null, 2)}
        </pre>
      )}
    </section>
  );
}
