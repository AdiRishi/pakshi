import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { IconButton, Spinner } from "../components/button.tsx";
import { useExplain } from "../errors.ts";
import { useSite } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";

interface PageBesideProps {
  entry: { collection: string; id: string };
  language: string;
  state: EntryState | null;
  path: string;
  onClose: () => void;
}

/** A link shows the draft for an hour in the browser that opened it, so it's renewed before that. */
const linkLasts = 50 * 60_000;

/** The page of the site with this draft in it. It loads again after each save. */
export function PageBeside({ entry, language, state, path, onClose }: PageBesideProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { address } = useSite();
  const frame = useRef<HTMLIFrameElement>(null);
  const preview = useQuery({
    queryKey: ["content.preview", entry, language],
    queryFn: () => api.call("content.preview", { ...entry, language }),
    enabled: state !== null,
    staleTime: Infinity,
    gcTime: 0,
    refetchInterval: linkLasts,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const showAgain = useEffectEvent(() => {
    if (frame.current && preview.data) frame.current.src = preview.data.url;
    // It wasn't finished before, and may be now.
    else if (preview.error) preview.refetch().catch(reportError);
  });
  // A page that there is only one of has an address before anybody has written something.
  const fixed = path.replace("$language", language);
  const live = state === null && !fixed.includes("$") ? new URL(fixed, address).href : undefined;
  const page = preview.data?.url ?? live;
  const revision = state?.revision;
  useEffect(() => showAgain(), [revision]);

  return (
    <aside
      aria-label={t("preview.title")}
      className="border-line bg-wash sticky top-0 flex h-dvh flex-col border-l"
    >
      <div className="flex min-h-17 items-center gap-2 pr-3 pl-5">
        <h2 className="flex-1 text-base">{t("preview.title")}</h2>
        {preview.isFetching && <Spinner />}
        <IconButton label={t("preview.close")} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </div>
      {page !== undefined ? (
        <iframe
          ref={frame}
          src={page}
          title={t("preview.title")}
          className="w-full flex-1 bg-white"
        />
      ) : (
        <p className="text-muted px-5 text-pretty whitespace-pre-line">
          {preview.error ? explain(preview.error) : state === null && t("preview.empty")}
        </p>
      )}
    </aside>
  );
}
