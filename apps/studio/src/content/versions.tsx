import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format/dates.ts";
import { useSiteLanguageName, useClock, useSite } from "../shell/site.ts";

interface VersionsProps {
  entry: { collection: string; id: string };
  pending: number | undefined;
  /** The draft says something else than what is online. */
  isChanged: boolean;
  onRestore: (number: number) => void;
  onClose: () => void;
}

/** Each time that it went online, and each draft that an earlier version replaced, with a way back. */
export function Versions({ entry, pending, isChanged, onRestore, onClose }: VersionsProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const { languages } = useSite();
  const nameOf = useSiteLanguageName();
  const versions = useQuery({ ...ask("content.versions", entry), staleTime: 0 });
  const online = versions.data?.find(({ isPublished }) => isPublished)?.number;
  return (
    <Dialog open title={t("versions.title")} description={t("versions.help")} onClose={onClose}>
      {versions.isPending && <Loading rows={3} />}
      {versions.isLoadingError && (
        <LoadFailed error={versions.error} retry={() => versions.refetch()} />
      )}
      {versions.data?.length === 0 && <p className="mt-5">{t("versions.none")}</p>}
      <ol className="divide-line mt-4 divide-y">
        {versions.data?.map((version) => (
          <li key={version.number} className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium wrap-anywhere">{version.title || t("common.untitled")}</p>
              <p className="text-muted-foreground text-sm">
                {version.isPublished
                  ? t("versions.online", {
                      when: formatMoment(version.at, clock),
                      by: version.by ?? t("versions.byItself"),
                    })
                  : t("versions.draft", {
                      when: formatMoment(version.at, clock),
                      by: version.by ?? "",
                    })}
              </p>
              {languages.length > 1 && version.isPublished && (
                <p className="text-muted-foreground text-sm">
                  {version.languages.map(nameOf).join(", ")}
                </p>
              )}
            </div>
            {version.number === online && !isChanged ? (
              <span className="text-muted-foreground">{t("versions.newest")}</span>
            ) : (
              <Button
                pending={pending === version.number}
                disabled={pending !== undefined}
                onClick={() => onRestore(version.number)}
              >
                {t(version.number === online ? "versions.undo" : "versions.restore")}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
