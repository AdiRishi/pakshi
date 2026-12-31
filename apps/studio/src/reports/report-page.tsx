import { labelOf } from "@repo/definition";
import { download, Empty, Loaded, Notice, useFormat, useUi, type Action } from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import clsx from "clsx";
import { Download } from "lucide-react";

import { api, type Answer } from "../api.ts";
import { useTableRoom } from "../components/use-width.ts";
import { useDescribe } from "../fields/describe.ts";
import { Show } from "../fields/show.tsx";
import { isBlank } from "../fields/values.ts";
import { words as ofFields } from "../fields/words.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, type Report } from "../shell/site.ts";
import { NotRefreshed, useRefresh, zoneName } from "./refresh.tsx";
import { useReportResult } from "./result.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/reports/$report");

export function ReportPage() {
  const { report: name } = route.useParams();
  const report = useSite().reports.find((one) => one.name === name);
  return report ? <ReportOf key={name} report={report} /> : <NotFound />;
}

function ReportOf({ report }: { report: Report }) {
  const text = useWords(words);
  const { timeZone, explain } = useUi();
  const { momentInside } = useFormat();
  const { name, label, help } = report;
  const { id, role, accessRevision } = useMe();
  const { address } = useSite();
  const query = useReportResult(
    {
      queryKey: ["reports.run", name, address, id, role.id, accessRevision],
      queryFn: () => api.call("reports.run", { name }),
    },
    accessRevision !== undefined,
  );
  const refresh = useRefresh(query.refetch);
  const { data, error } = query;
  const since = momentInside(query.dataUpdatedAt);
  const save: Action = {
    label: text.download,
    icon: <Download aria-hidden />,
    onAction: async () => {
      const file = await api.call("reports.export", { name });
      download({ name: file.name, type: "text/csv", content: file.csv });
    },
  };
  return (
    <Page
      title={label}
      facts={
        <>
          {help !== null && <p className="max-w-prose text-pretty">{help}</p>}
          {data && <p>{text.dataFrom(since, zoneName(timeZone))}</p>}
        </>
      }
      actions={data?.rows.length ? [refresh, save] : [refresh]}
    >
      {data && error && <NotRefreshed why={explain(error)} since={since} />}
      <Loaded from={query}>{(all) => <Rows report={report} data={all} />}</Loaded>
    </Page>
  );
}

interface RowsProps {
  report: Report;
  data: Answer<"reports.run">;
}

function Rows({ report, data }: RowsProps) {
  const text = useWords(words);
  const { nothing } = useWords(ofFields);
  const describe = useDescribe();
  const { number } = useFormat();
  const hasRoom = useTableRoom();
  const { rows, titles, isCut } = data;
  if (!rows.length) return <Empty title={text.none}>{text.noneHelp}</Empty>;
  const columns = Object.entries(report.columns).map(([name, field]) => ({
    name,
    field,
    isNumber: field.kind === "number" || field.kind === "money",
  }));
  return (
    <>
      {isCut && <Notice title={text.cut(number(rows.length))}>{text.cutHelp}</Notice>}
      <div className="ui-panel ui-list">
        {hasRoom ? (
          <div className="rounded-t-panel overflow-x-auto">
            <table
              aria-label={report.label}
              className="[&_tr]:border-border w-full [&_:is(td,th)]:px-3 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top [&_:is(td,th):first-child]:ps-(--ui-inset) [&_:is(td,th):last-child]:pe-(--ui-inset) [&_tr]:border-b"
            >
              <thead>
                <tr>
                  {columns.map(({ name, field, isNumber }) => (
                    <th
                      key={name}
                      scope="col"
                      className={clsx(
                        "text-muted-foreground bg-canvas py-1.5 text-xs font-normal whitespace-nowrap",
                        isNumber && "text-end!",
                      )}
                    >
                      {labelOf(name, field)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {columns.map(({ name, field, isNumber }, at) => {
                      const Cell = at === 0 ? "th" : "td";
                      return (
                        <Cell
                          key={name}
                          scope={at === 0 ? "row" : undefined}
                          className={clsx(
                            "max-w-80 py-2.5 wrap-anywhere",
                            isNumber && "text-end! tabular-nums",
                          )}
                        >
                          {/* An empty cell under a number would read as zero. */}
                          {isNumber && isBlank(row[name]) ? (
                            <span className="text-muted-foreground font-normal">{nothing}</span>
                          ) : (
                            describe(field, row[name], titles)
                          )}
                        </Cell>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul aria-label={report.label} className="divide-border border-border divide-y border-b">
            {rows.map((row, index) => (
              <li key={index} className="px-(--ui-inset) py-3">
                <dl className="grid gap-1">
                  {columns.map(({ name, field }, at) => (
                    <div key={name} className="flex justify-between gap-6">
                      <dt className={at === 0 ? "sr-only" : "text-muted-foreground"}>
                        {labelOf(name, field)}
                      </dt>
                      <dd
                        className={clsx(
                          "min-w-0 wrap-anywhere tabular-nums",
                          at === 0 ? "font-semibold" : "text-end",
                        )}
                      >
                        <Show field={field} value={row[name]} titles={titles} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground px-(--ui-inset) py-3 tabular-nums">
          {text.rows(rows.length, number(rows.length))}
        </p>
      </div>
    </>
  );
}
