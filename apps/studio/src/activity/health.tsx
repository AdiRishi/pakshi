import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { buttonClass } from "../components/button.tsx";
import { LoadFailed } from "../components/states.tsx";
import { readLabel } from "../i18n/index.ts";
import { useOpens } from "../shell/entries.ts";
import { healthQuery } from "./data.ts";

/** A module can name a list with its filters, such as `/payments?status=undelivered`. */
function OpenPlace({ address }: { address: string }) {
  const { t } = useTranslation();
  const opens = useOpens();
  const { pathname, searchParams } = new URL(address, window.location.origin);
  if (!opens(pathname)) return null;
  return (
    <Link to={pathname} search={Object.fromEntries(searchParams)} className={buttonClass()}>
      {t("activity.jobs.open")}
    </Link>
  );
}

/** Problems that a module found in its own data. Failed jobs have a list of their own below. */
export function Health() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(healthQuery);
  if (!data) return error && <LoadFailed error={error} retry={() => refetch()} />;
  const problems = data.filter(({ module }) => module !== "jobs");
  if (!problems.length) return null;
  return (
    <ul aria-label={t("activity.jobs.health")} className="mt-3 grid gap-2 px-5 lg:px-8">
      {problems.map((problem, index) => (
        <li
          key={index}
          className="bg-beak-wash flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl px-4 py-3"
        >
          <p className="min-w-0 flex-1 basis-48 text-pretty">
            {problem.for === "staff" ? readLabel(problem.message) : t("activity.jobs.askOperator")}
          </p>
          {problem.for === "staff" && problem.open !== undefined && (
            <OpenPlace address={problem.open} />
          )}
        </li>
      ))}
    </ul>
  );
}
