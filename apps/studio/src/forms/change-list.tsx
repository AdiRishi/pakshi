import { useTranslation } from "react-i18next";

import { useLocale } from "../i18n/index.ts";
import { describeLimits } from "./controls.ts";
import type { Change, Detail } from "./questions.ts";

const tone = {
  added: "text-mint-ink",
  edited: "text-ink",
  removed: "text-danger",
};

export function ChangeList({ changes }: { changes: readonly Change[] }) {
  const { t } = useTranslation();
  return (
    <ul className="divide-line bg-mist mt-4 max-h-[45dvh] divide-y overflow-y-auto overscroll-contain rounded-xl px-4">
      {changes.map((change) =>
        change.kind === "reordered" ? (
          <li key="reordered" className="grid gap-x-4 py-3 sm:grid-cols-[5.5rem_minmax(0,1fr)]">
            <span className="font-medium">{t("forms.change.moved")}</span>
            <span className="text-pretty">{t("forms.change.reordered")}</span>
          </li>
        ) : (
          <li
            key={`${change.kind}-${change.id}`}
            className="grid gap-x-4 py-3 sm:grid-cols-[5.5rem_minmax(0,1fr)]"
          >
            <span className={`font-medium ${tone[change.kind]}`}>
              {t(`forms.change.${change.kind}`)}
            </span>
            <div className="min-w-0 wrap-anywhere">
              <p className="text-pretty">{change.label}</p>
              {change.kind === "edited" &&
                change.details.map((detail) => (
                  <p key={detail.kind} className="text-muted mt-0.5 text-pretty">
                    <DetailText detail={detail} />
                  </p>
                ))}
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
  switch (detail.kind) {
    case "label":
      return t("forms.change.label", { from: detail.from });
    case "control":
      return t("forms.change.control", {
        from: t(`forms.control.${detail.from}`),
        to: t(`forms.control.${detail.to}`),
      });
    case "limits":
    case "options":
      return t(`forms.change.${detail.kind}`, {
        from: describeLimits(t, detail.from, locale) ?? t("forms.limits.none"),
        to: describeLimits(t, detail.to, locale) ?? t("forms.limits.none"),
      });
    default:
      return t(`forms.change.${detail.kind}`);
  }
}
