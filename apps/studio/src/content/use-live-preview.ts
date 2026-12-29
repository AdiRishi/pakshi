import type { Fields } from "@repo/definition";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import * as z from "zod/mini";

import type { Values } from "../fields/values.ts";
import { PreviewClick, fieldTargets } from "./preview-target.ts";

const Ready = z.object({
  pakshi: z.literal("preview"),
  language: z.string(),
  fields: z.array(z.tuple([z.string(), z.nullable(z.string())])),
});

export interface LivePreview {
  fields: Fields;
  values: Values;
  saved: Values;
  language: string;
  onPreviewClick: (click: z.infer<typeof PreviewClick>) => void;
}

interface Page extends LivePreview {
  id: string;
  origin: string | null;
  frame: RefObject<HTMLIFrameElement | null>;
}

interface Connected {
  port: MessagePort;
  language: string;
  elements: Map<string, number[]>;
}

/** Only replace a plain text that the page rendered verbatim. The next save renders the full site. */
export function useLivePreview({
  frame,
  origin,
  id,
  language,
  fields,
  saved,
  values,
  onPreviewClick,
}: Page) {
  const connected = useRef<Connected | null>(null);
  const scroll = useRef(new Map<string, number>());
  const [mismatch, setMismatch] = useState<{ wanted: string; shown: string }>();
  const otherLanguage = mismatch?.wanted === language ? mismatch.shown : undefined;
  const texts = (values: Values) =>
    new Map(
      fieldTargets(fields, values).flatMap(({ keys, direct }) =>
        direct === undefined ? [] : [[JSON.stringify([id, language, ...keys]), direct] as const],
      ),
    );

  const update = useEffectEvent(() => {
    const page = connected.current;
    if (!origin || !page || page.language !== language || !page.elements.size) return;
    const changes = [...texts(values)].flatMap(([key, value]) =>
      (page.elements.get(key) ?? []).map((index) => [index, value]),
    );
    page.port.postMessage({ changes });
  });
  useEffect(() => update(), [values]);

  const hear = useEffectEvent((event: MessageEvent) => {
    if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
    const port = event.ports[0];
    if (port) {
      const ready = z.safeParse(Ready, event.data);
      if (!ready.success) return;
      connected.current?.port.close();
      const initial = texts(saved);
      const elements = new Map<string, number[]>();
      for (const [index, [key, text]] of ready.data.fields.entries()) {
        if (text !== null && initial.get(key) === text)
          elements.set(key, [...(elements.get(key) ?? []), index]);
      }
      const shown = ready.data.language.toLowerCase();
      const wanted = language.toLowerCase();
      const different = shown && shown !== wanted && !wanted.startsWith(shown + "-");
      setMismatch(different ? { wanted: language, shown: ready.data.language } : undefined);
      port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (typeof data === "number") scroll.current.set(language, data);
      };
      port.postMessage({ top: scroll.current.get(language) ?? 0 });
      connected.current = { port, language, elements };
      update();
      return;
    }
    const click = z.safeParse(PreviewClick, event.data);
    if (!click.success || (otherLanguage && !("field" in click.data))) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(reportError);
    onPreviewClick(click.data);
  });
  useEffect(() => {
    if (!origin) return;
    const listen = (event: MessageEvent) => hear(event);
    window.addEventListener("message", listen);
    return () => {
      connected.current?.port.close();
      connected.current = null;
      window.removeEventListener("message", listen);
    };
  }, [language, origin]);
  return otherLanguage;
}
