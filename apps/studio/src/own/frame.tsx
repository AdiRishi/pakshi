import type { Json } from "@repo/definition/wire";
import { UiProvider, french, english } from "@repo/ui";
import * as ui from "@repo/ui/studio";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";

import type { Question } from "../api.ts";
import { useReportResult } from "../reports/result.ts";
import type { ActionRequest } from "./action.tsx";
import type { ModuleActionRequest } from "./module-action.tsx";
import type { OpenRecord, ReturnedFrom } from "./page.tsx";

declare const pakshiPage: { component: React.ComponentType<object> };

export interface Start {
  readonly code: string;
  readonly returnedFrom: ReturnedFrom | undefined;
  readonly fonts: readonly {
    readonly family: string;
    readonly weight: string;
    readonly unicodeRange: string;
    readonly bytes: ArrayBuffer;
  }[];
  readonly language: "en" | "fr";
  readonly locale: string;
  readonly timeZone: string;
  readonly scheme: string;
  readonly name: string;
  readonly scoped: boolean;
  readonly permissions: readonly string[];
  readonly collections: Record<string, string>;
  readonly firstLanguage: string;
}

const defined = (values: Readonly<Record<string, Json | undefined>>) =>
  Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, Json] => entry[1] !== undefined),
  );

function startPage(start: Start, port: MessagePort) {
  const { language, timeZone, permissions, name } = start;
  const failed = () => port.postMessage({ kind: "failed" });
  window.addEventListener("error", failed);
  window.addEventListener("unhandledrejection", failed);
  document.documentElement.lang = language;
  document.documentElement.style.colorScheme = start.scheme;
  for (const { family, bytes, weight, unicodeRange } of start.fonts)
    document.fonts.add(new FontFace(family, bytes, { weight, unicodeRange }));

  function ask(kind: "query" | "module", key: string, input: Json) {
    const { port1, port2 } = new MessageChannel();
    return new Promise<Json>((resolve, reject) => {
      port1.onmessage = ({ data }: MessageEvent<{ error: string } | { ok: Json }>) => {
        port1.close();
        if ("error" in data) reject(new Error(data.error));
        else resolve(data.ok);
      };
      port.postMessage({ kind, key, input }, [port2]);
    });
  }

  /** Studio returns focus to the iframe, but the browser can leave it on the frame's body. */
  function returnFocusAfterDialog() {
    const opener = document.activeElement;
    if (opener instanceof HTMLElement && opener !== document.body)
      window.addEventListener(
        "focus",
        () => {
          if (opener.isConnected && document.activeElement === document.body)
            opener.focus({ preventScroll: true });
        },
        { once: true },
      );
  }

  const props = {
    language,
    timeZone,
    ui,
    returnedFrom: start.returnedFrom,
    staff: { name, can: (permission: string) => permissions.includes(permission) },
    useReport(name: string) {
      return useReportResult(
        {
          queryKey: ["reports.run", name],
          queryFn: () => ask("query", "reports.run", { name }),
        },
        start.scoped,
      );
    },
    useList(
      collection: string,
      {
        enabled = true,
        language = start.firstLanguage,
        where = {},
        ...options
      }: Partial<
        Pick<Question<"records.list">, "limit" | "search" | "total" | "cursor" | "orderBy">
      > & {
        enabled?: boolean;
        language?: string;
        where?: Readonly<Record<string, Json | undefined>>;
      } = {},
    ) {
      const call = start.collections[collection];
      const input = {
        show: "all",
        search: null,
        cursor: null,
        where: defined(where),
        orderBy: [],
        ...(call === "content.list" && { language }),
        ...defined(options),
        collection,
      };
      return useQuery({
        queryKey: ["list", input],
        enabled,
        queryFn: () => ask("query", call ?? "", input),
      });
    },
    useQuery(operation: string, input: Json) {
      return useQuery({
        queryKey: ["module", operation, input],
        queryFn: () => ask("module", operation, input),
      });
    },
    openAction(
      collection: string,
      id: string,
      action: string,
      initial: ActionRequest["initial"] = {},
    ) {
      returnFocusAfterDialog();
      port.postMessage({ kind: "action", collection, id, action, initial } satisfies ActionRequest);
    },
    openModuleAction(operation: string, input: ModuleActionRequest["input"]) {
      returnFocusAfterDialog();
      port.postMessage({ kind: "module-action", operation, input } satisfies ModuleActionRequest);
    },
    openRecord: (collection: string, id: string, filters?: ReturnedFrom["filters"]) =>
      port.postMessage({ kind: "open", collection, id, filters } satisfies OpenRecord),
  };

  Object.assign(window, { React, jsxRuntime });
  const script = document.createElement("script");
  script.textContent = start.code;
  document.body.append(script);
  const { component: Component } = pakshiPage;
  const root = document.getElementById("root");
  if (!root) return failed();
  root.className = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (data === "refresh") client.invalidateQueries().catch(reportError);
  };
  createRoot(root, { onUncaughtError: failed }).render(
    <UiProvider
      language={start.locale}
      timeZone={timeZone}
      texts={language === "fr" ? french : english}
      explain={(error) => error.message}
      loadPlaceForm={async () => {
        throw new Error("Address lookup isn't available here.");
      }}
    >
      <QueryClientProvider client={client}>
        <Component {...props} />
      </QueryClientProvider>
    </UiProvider>,
  );
  new ResizeObserver(() => port.postMessage({ kind: "size", height: root.offsetHeight })).observe(
    root,
  );
}

Object.assign(window, { startPage });
