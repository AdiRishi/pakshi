import type { Question } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { TextChange } from "../components/text-change.tsx";
import { capitalize, formatBytes } from "../format.ts";
import { useLanguageName, useLocale } from "../i18n/index.ts";
import { describeCondition, describeLimits, describeTypes } from "./controls.ts";
import type { FileQuestion } from "./files.ts";
import type { Change, Detail } from "./questions.ts";

const tone = {
  added: "text-mint-ink",
  edited: "text-ink",
  removed: "text-danger",
};

const rowClass = "grid gap-x-4 py-3 sm:grid-cols-[5.5rem_minmax(0,1fr)]";

export function ChangeList({ changes }: { changes: readonly Change[] }) {
  const { t } = useTranslation();
  return (
    <ul className="divide-line bg-mist mt-4 max-h-[45dvh] divide-y overflow-y-auto overscroll-contain rounded-xl px-4">
      {changes.map((change) =>
        change.kind === "reordered" ? (
          <li key="reordered" className={rowClass}>
            <span className="font-medium">{t("forms.change.moved")}</span>
            <span className="text-pretty">{t("forms.change.reordered")}</span>
          </li>
        ) : (
          <li key={`${change.kind}-${change.id}`} className={rowClass}>
            <span className={`font-medium ${tone[change.kind]}`}>
              {t(`forms.change.${change.kind}`)}
            </span>
            <div className="min-w-0 wrap-anywhere">
              <p className="text-pretty">{change.label}</p>
              {change.kind !== "removed" && change.details.length > 0 && (
                <ul className="mt-1.5 grid gap-1.5">
                  {change.details.map((detail) => (
                    <li key={"locale" in detail ? `${detail.kind}-${detail.locale}` : detail.kind}>
                      <DetailText detail={detail} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        ),
      )}
    </ul>
  );
}

function DetailText({ detail }: { detail: Detail }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const languageName = useLanguageName();
  switch (detail.kind) {
    case "nowRequired":
    case "nowOptional":
    case "values":
      return <p className="text-muted text-pretty">{t(`forms.change.${detail.kind}`)}</p>;
    case "control":
      return (
        <Difference
          name={t("forms.change.control")}
          from={detail.from && t(`forms.control.${detail.from}`)}
          to={t(`forms.control.${detail.to}`)}
        />
      );
    case "limits":
      if (detail.to.control === "file") return <FileLimits from={detail.from} to={detail.to} />;
      return (
        <Difference
          name={t("forms.change.limits")}
          from={detail.from && describeLimits(t, detail.from, locale)}
          to={describeLimits(t, detail.to, locale)}
        />
      );
    case "condition":
      return (
        <Difference
          name={t("forms.change.condition")}
          from={detail.from && describeCondition(t, detail.from)}
          to={detail.to && describeCondition(t, detail.to)}
        />
      );
    default: {
      const name = t(`forms.change.${detail.kind}`);
      return (
        <Difference
          name={
            detail.locale
              ? t("forms.change.inLanguage", {
                  name,
                  language: capitalize(languageName(detail.locale)),
                })
              : name
          }
          from={detail.from}
          to={detail.to}
        />
      );
    }
  }
}

/** Types and size change separately, and reading them as one phrase would blur which one did. */
function FileLimits({ from, to }: { from: Question | undefined; to: FileQuestion }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const before = from?.control === "file" ? from : undefined;
  const oldTypes = before && describeTypes(before, locale);
  const newTypes = describeTypes(to, locale);
  return (
    <div className="grid gap-1.5">
      {oldTypes !== newTypes && (
        <Difference name={t("forms.field.fileTypes")} from={oldTypes} to={newTypes} />
      )}
      {before?.maxBytes !== to.maxBytes && (
        <Difference
          name={t("forms.field.maxBytes")}
          from={before && formatBytes(before.maxBytes, locale)}
          to={formatBytes(to.maxBytes, locale)}
        />
      )}
    </div>
  );
}

interface DifferenceProps {
  name: string;
  from: string | undefined;
  to: string | undefined;
}

function Difference({ name, from = "", to = "" }: DifferenceProps) {
  return (
    <div className="grid gap-x-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
      <p className="text-muted">{name}</p>
      <TextChange from={from} to={to} />
    </div>
  );
}
