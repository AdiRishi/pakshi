import { Button, Failed, Loading, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ask } from "../api.ts";
import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import type { Delivery } from "./data.ts";
import { type Look, PreviewModes, Received } from "./preview.tsx";
import { words } from "./words.ts";

export function SavedCopy({ delivery }: { delivery: Delivery }) {
  const text = useWords(words);
  const [open, setOpen] = useState(false);
  const [look, setLook] = useState<Look>(usePreviewRoom() ? "wide" : "narrow");
  const { moment } = useFormat();
  const { data, error, refetch, isFetching } = useQuery({
    ...ask("email.copy", { delivery: delivery.id }),
    enabled: open,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) => {
      const copy = state.data;
      if (copy?.state === "writing") return 3000;
      if (copy?.state !== "available") return false;
      return Math.min(86_400_000, Math.max(1000, copy.expiresAt - Date.now()));
    },
  });
  if (!open) return <Button label={text.viewCopy} onAction={() => setOpen(true)} />;
  if (error)
    return (
      <Failed
        error={error}
        onRetry={async () => {
          await refetch();
        }}
      />
    );
  if (!data || isFetching) return <Loading />;
  if (data.state !== "available") return <p>{text.copies[data.state]}</p>;
  return (
    <section
      aria-label={text.savedCopy}
      className="border-border grid min-w-0 grid-cols-1 gap-3 border-t pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base">{text.savedCopy}</h2>
        <PreviewModes look={look} onChange={setLook} />
      </div>
      <p className="text-muted-foreground">
        {text.copyWhy} {text.expires(moment(data.expiresAt))}
      </p>
      {data.omitted && <p>{text.omissions}</p>}
      <Received
        preview={{ ...data.message, html: inertEmail(data.message.html) }}
        from={null}
        look={look}
        language={delivery.language ?? "und"}
      />
    </section>
  );
}

const tags = new Set(
  "head body style div span p a br h1 h2 h3 table tbody tr th td strong b i em hr img".split(" "),
);
const attributes = new Set(
  "style class align dir lang width height alt cellspacing cellpadding border".split(" "),
);

// Parse offscreen without a browsing context. Only email layout and text reach the frame.
function inertEmail(html: string) {
  const doc = document.implementation.createHTMLDocument();
  doc.documentElement.innerHTML = html;
  for (const element of doc.documentElement.querySelectorAll("*")) {
    if (!(element instanceof HTMLElement) || !tags.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const name of element.getAttributeNames())
      if (!attributes.has(name)) element.removeAttribute(name);
  }
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content =
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  doc.head.prepend(policy);
  return "<!doctype html>" + doc.documentElement.outerHTML;
}
