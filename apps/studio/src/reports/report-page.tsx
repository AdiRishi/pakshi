import { labelOf } from "@repo/definition";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { DownloadButton } from "../components/download-button.tsx";
import { Empty, Loading, LoadFailed, Notice } from "../components/states.tsx";
import { useTableRoom } from "../components/use-width.ts";
import { useDescribe } from "../fields/describe.ts";
import { ShowAll } from "../fields/show.tsx";
import { Page } from "../layout/page.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useSite, type Report } from "../shell/site.ts";

const route = getRouteApi("/studio/reports/$report");

export function ReportPage() {
  const { t } = useTranslation();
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
            {t("reports.again")}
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
  const { t } = useTranslation();
  const describe = useDescribe();
  const hasRoom = useTableRoom();
  const { rows, titles, isCut } = data;
  if (!rows.length) return <Empty title={t("reports.none")} help={t("reports.noneHelp")} />;
  const columns = Object.entries(report.columns);
  const isNumber = (kind: string) => kind === "number" || kind === "money";
  return (
    <>
      {isCut && (
        <div className="mb-4">
          <Notice>{t("reports.cut", { count: rows.length })}</Notice>
        </div>
      )}
      {hasRoom ? (
        <div className="relative overflow-x-auto">
          <table aria-label={report.label} className="min-w-[60%] border-collapse">
            <thead>
              <tr className="border-line border-b">
                {columns.map(([name, field]) => (
                  <th
                    key={name}
                    scope="col"
                    className={clsx(
                      "text-muted-foreground px-2 py-2 text-sm font-normal whitespace-nowrap",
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
                <tr key={index} className="border-line border-b">
                  {columns.map(([name, field]) => (
                    <td
                      key={name}
                      className={clsx(
                        "max-w-80 px-2 py-2.5 wrap-anywhere",
                        isNumber(field.kind) && "text-right",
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
        <ul className="divide-line border-line divide-y border-y">
          {rows.map((row, index) => (
            <li key={index} className="py-4">
              <ShowAll fields={report.columns} values={row} titles={titles} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground mt-4">{t("reports.rows", { count: rows.length })}</p>
    </>
  );
}
