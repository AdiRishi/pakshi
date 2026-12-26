import { Button } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Maximize2, Minimize2, Monitor, Smartphone } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import * as z from "zod/mini";

import { api } from "../api.ts";
import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { useSite } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { words } from "./editor-words.ts";
import { Pressed } from "./pressed.ts";

interface PagePreviewProps {
  entry: { collection: string; id: string };
  language: string;
  state: EntryState | null;
  path: string;
  /** Whether the page has the draft of now, without what isn't finished. */
  isShown: boolean;
  isUnfinished: boolean;
  onPress: (pressed: z.infer<typeof Pressed>) => void;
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
  onPress,
}: PagePreviewProps) {
  const text = useWords(words);
  const explain = useExplain();
  const { address } = useSite();
  const { isLooking } = useMe();
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState<keyof typeof widths>("computer");
  const { ref: room, width: available } = useWidth();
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

  const hear = useEffectEvent(({ source, data }: MessageEvent) => {
    if (source !== frame.current?.contentWindow) return;
    const pressed = z.safeParse(Pressed, data);
    if (!pressed.success) return;
    // The field that somebody wants to change stands beside the small one.
    if (document.fullscreenElement) document.exitFullscreen().catch(reportError);
    onPress(pressed.data);
  });
  useEffect(() => {
    const listen = (event: MessageEvent) => hear(event);
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  // A page that there is only one of has an address before anybody has written something.
  const fixed = path.replace("$language", language);
  const live = state === null && !fixed.includes("$") ? new URL(fixed, address).href : undefined;
  const page = preview.data?.url ?? live;
  const width = widths[size];
  const scale = Math.min(1, (available || width) / width);
  return (
    <section
      ref={whole}
      aria-label={text.page}
      className={
        isLarge ? "bg-background grid grid-rows-[auto_minmax(0,1fr)] gap-2 p-4" : "grid gap-2"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground">
          {page === undefined
            ? isLooking
              ? text.pageNotNow
              : text.pageEmpty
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
      <div
        ref={room}
        className={`bg-muted flex justify-center overflow-hidden ${isLarge ? "" : "h-[calc(100dvh-9rem)]"}`}
      >
        {page !== undefined ? (
          <iframe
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

/** How wide an element is, whenever that changes. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
