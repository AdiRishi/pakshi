import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format/dates.ts";
import { useLanguageName } from "../i18n/index.ts";
import { useClock, useSite } from "../shell/site.ts";

interface VersionsProps {
  entry: { collection: string; id: string };
  pending: number | undefined;
  onRestore: (number: number) => void;
  onClose: () => void;
}

/** Each time that it went online, with a way back. */
export function Versions({ entry, pending, onRestore, onClose }: VersionsProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const { languages } = useSite();
  const nameOf = useLanguageName();
  const versions = useQuery({ ...ask("content.versions", entry), staleTime: 0 });
  return (
    <Dialog open title={t("versions.title")} description={t("versions.help")} onClose={onClose}>
      {versions.isPending && <Loading rows={3} />}
      {versions.isLoadingError && (
        <LoadFailed error={versions.error} retry={() => versions.refetch()} />
      )}
      {versions.data?.length === 0 && <p className="mt-5">{t("versions.none")}</p>}
      <ol className="divide-line mt-4 divide-y">
        {versions.data?.map((version, index) => (
          <li key={version.number} className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{formatMoment(version.publishedAt, clock)}</p>
              <p className="text-muted text-sm">
                {[
                  version.publishedBy ?? t("versions.byItself"),
                  languages.length > 1 && version.languages.map(nameOf).join(", "),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </div>
            <Button
              pending={pending === version.number}
              disabled={pending !== undefined}
              onClick={() => onRestore(version.number)}
            >
              {t(index === 0 ? "versions.undo" : "versions.restore")}
            </Button>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
