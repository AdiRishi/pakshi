import { labelOf } from "@repo/definition";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";

import { api, ask, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { DownloadButton } from "../components/download-button.tsx";
import { Empty, Loading, LoadFailed, Notice } from "../components/states.tsx";
import { useTableRoom } from "../components/use-width.ts";
import { useDescribe } from "../fields/describe.ts";
import { ShowAll } from "../fields/show.tsx";
import { useWords } from "../i18n/words.ts";
import { Page } from "../layout/page.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useSite, type Report } from "../shell/site.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/reports/$report");

export function ReportPage() {
  const text = useWords(words);
  const { report: name } = route.useParams();
  const report = useSite().reports.find((one) => one.name === name);
  const query = useQuery({ ...ask("reports.run", { name }), enabled: report !== undefined });
  if (!report) return <NotFound />;
  return (
    <Page
      title={report.label}
      note={report.help ?? undefined}
      actions={
        <>
          <Button
            icon={<RefreshCw aria-hidden />}
            pending={query.isFetching}
            onClick={() => {
              query.refetch().catch(reportError);
            }}
          >
            {text.again}
          </Button>
          {query.data && query.data.rows.length > 0 && (
            <DownloadButton make={() => api.call("reports.export", { name })} />
          )}
        </>
      }
    >
      {query.data && <Rows report={report} data={query.data} />}
      {query.isPending && <Loading rows={6} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
    </Page>
  );
}

function Rows({ report, data }: { report: Report; data: Answer<"reports.run"> }) {
  const text = useWords(words);
  const describe = useDescribe();
  const hasRoom = useTableRoom();
  const { rows, titles, isCut } = data;
  if (!rows.length) return <Empty title={text.none} help={text.noneHelp} />;
  const columns = Object.entries(report.columns);
  const isNumber = (kind: string) => kind === "number" || kind === "money";
  return (
    <>
      {isCut && (
        <div className="mb-4">
          <Notice>{text.cut(rows.length)}</Notice>
        </div>
      )}
      {hasRoom ? (
        <div className="ui-panel ui-list relative overflow-x-auto">
          <table aria-label={report.label} className="w-full border-collapse">
            <thead>
              <tr className="border-line border-b">
                {columns.map(([name, field]) => (
                  <th
                    key={name}
                    scope="col"
                    className={clsx(
                      "text-muted-foreground bg-canvas px-2 py-2 text-xs font-normal whitespace-nowrap first:ps-(--ui-inset) last:pe-(--ui-inset)",
                      isNumber(field.kind) ? "text-right" : "text-left",
                    )}
                  >
                    {labelOf(name, field)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className="border-line not-last:border-b">
                  {columns.map(([name, field]) => (
                    <td
                      key={name}
                      className={clsx(
                        "max-w-80 px-2 py-2.5 wrap-anywhere first:ps-(--ui-inset) last:pe-(--ui-inset)",
                        isNumber(field.kind) && "text-right tabular-nums",
                      )}
                    >
                      {describe(field, row[name], titles)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="ui-panel ui-list divide-line divide-y">
          {rows.map((row, index) => (
            <li key={index} className="px-(--ui-inset) py-4">
              <ShowAll fields={report.columns} values={row} titles={titles} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground mt-4">{text.rows(rows.length)}</p>
    </>
  );
}
