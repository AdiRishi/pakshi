import { Button, useWidth } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Maximize2, Minimize2, Monitor, Smartphone } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { api } from "../api.ts";
import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { useSite } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { words } from "./editor-words.ts";
import { useLivePreview, type LivePreview } from "./use-live-preview.ts";

interface PagePreviewProps extends LivePreview {
  entry: { collection: string; id: string };
  state: EntryState | null;
  path: string;
  /** Whether the page has the draft of now, without what isn't finished. */
  isShown: boolean;
  isUnfinished: boolean;
}

/** A link shows the draft for an hour in the browser that opened it, so it's renewed before that. */
const linkLasts = 50 * 60_000;
const widths = { phone: 390, computer: 1200 };

/** The page of the site with this draft in it, as wide as a phone or a computer. It loads again after each save. */
export function PagePreview({
  entry,
  language,
  state,
  path,
  isShown,
  isUnfinished,
  ...liveDraft
}: PagePreviewProps) {
  const text = useWords(words);
  const explain = useExplain();
  const { address, languages } = useSite();
  const { isLooking } = useMe();
  const frame = useRef<HTMLIFrameElement>(null);
  const [chosen, setSize] = useState<keyof typeof widths>();
  const { ref: room, width: available } = useWidth();
  const size = chosen ?? (available < 640 ? "phone" : "computer");
  const whole = useRef<HTMLElement>(null);
  const [isLarge, setIsLarge] = useState(false);
  useEffect(() => {
    const change = () => setIsLarge(document.fullscreenElement === whole.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  const preview = useQuery({
    queryKey: ["content.preview", entry, language],
    queryFn: () => api.call("content.preview", { ...entry, language }),
    enabled: state !== null && !isLooking,
    staleTime: Infinity,
    gcTime: 0,
    refetchInterval: linkLasts,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const revision = state?.revision;
  const showAgain = useEffectEvent(() => {
    if (frame.current && preview.data) frame.current.src = preview.data.url;
    // It wasn't finished before, and may be now.
    else if (preview.error) preview.refetch().catch(reportError);
  });
  useEffect(() => showAgain(), [revision]);

  const otherLanguage = useLivePreview({
    ...liveDraft,
    frame,
    id: entry.id,
    language,
    origin: preview.data && !isLooking ? new URL(preview.data.url).origin : null,
  });

  // A page that there is only one of has an address before anybody has written something.
  const fixed = path.replace("$language", language);
  const live = state === null && !fixed.includes("$") ? new URL(fixed, address) : undefined;
  if (live && languages.length > 1 && !path.includes("$language"))
    live.searchParams.set("language", language);
  const page = isLooking ? undefined : (preview.data?.url ?? live?.href);
  const width = widths[size];
  const scale = Math.min(1, (available || width) / width);
  return (
    <section
      ref={whole}
      aria-label={text.page}
      className={`grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-2 ${isLarge ? "bg-background p-4" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground">
          {page === undefined
            ? isLooking
              ? text.pageNotNow
              : text.pageEmpty
            : otherLanguage
              ? text.previewLanguage(otherLanguage)
              : isUnfinished
                ? isShown
                  ? text.leavesOut
                  : text.isOlder
                : text.pressToChange}
        </p>
        <div className="flex">
          <Button
            variant={size === "phone" ? "outline" : "quiet"}
            isIconOnly
            label={text.onPhone}
            icon={<Smartphone aria-hidden />}
            onAction={() => setSize("phone")}
          />
          <Button
            variant={size === "computer" ? "outline" : "quiet"}
            isIconOnly
            label={text.onComputer}
            icon={<Monitor aria-hidden />}
            onAction={() => setSize("computer")}
          />
          <Button
            variant="quiet"
            isIconOnly
            label={isLarge ? text.showSmall : text.showLarge}
            icon={isLarge ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
            onAction={() =>
              isLarge ? document.exitFullscreen() : whole.current?.requestFullscreen()
            }
          />
        </div>
      </div>
      <div ref={room} className="bg-muted flex min-h-0 justify-center overflow-clip">
        {page !== undefined ? (
          <iframe
            key={language}
            ref={frame}
            src={page}
            title={text.page}
            // Without the right to lead this tab to another address.
            sandbox="allow-scripts allow-same-origin allow-forms"
            className="shrink-0 origin-top bg-white"
            style={{ width, height: `${100 / scale}%`, scale: String(scale) }}
          />
        ) : (
          <p className="text-muted-foreground max-w-prose self-start p-5 text-pretty whitespace-pre-line">
            {!isUnfinished && preview.error && explain(preview.error)}
          </p>
        )}
      </div>
    </section>
  );
}
