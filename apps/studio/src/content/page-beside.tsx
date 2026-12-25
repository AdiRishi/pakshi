import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { IconButton, Spinner } from "../components/button.tsx";
import { useExplain } from "../errors.ts";
import type { EntryState } from "./draft.ts";

interface PageBesideProps {
  entry: { collection: string; id: string };
  language: string;
  state: EntryState | null;
  onClose: () => void;
}

/** The page of the site with this draft in it. It loads again after each save. */
export function PageBeside({ entry, language, state, onClose }: PageBesideProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const preview = useQuery({
    queryKey: ["content.preview", entry, language, state?.revision],
    queryFn: () => api.call("content.preview", { ...entry, language }),
    enabled: state !== null,
    // Each address works once.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    placeholderData: (last) => last,
  });
  return (
    <aside
      aria-label={t("preview.title")}
      className="border-line bg-wash sticky top-0 flex h-dvh flex-col border-l"
    >
      <div className="flex items-center gap-2 py-1.5 pr-2 pl-4">
        <h2 className="flex-1 text-base">{t("preview.title")}</h2>
        {preview.isFetching && <Spinner />}
        <IconButton label={t("preview.close")} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </div>
      {preview.data ? (
        <iframe
          src={preview.data.url}
          title={t("preview.title")}
          className="w-full flex-1 bg-white"
        />
      ) : (
        <p className="text-muted px-4 py-3 text-pretty">
          {preview.error ? explain(preview.error) : state === null && t("preview.empty")}
        </p>
      )}
    </aside>
  );
}
