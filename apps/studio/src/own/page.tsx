import { Empty, Loaded, Page, useColorScheme, useUi } from "@repo/ui";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import * as z from "zod/mini";

import { api } from "../api.ts";
import { inLanguages, useWords } from "../i18n/words.ts";
import { forgetWay } from "../lists/way.ts";
import { linkToRecord } from "../records/link.ts";
import { useMe } from "../shell/me.ts";
import { linkTo, type MenuItem } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useSite } from "../shell/site.ts";
import { actionRequest, RequestedAction, type ActionRequest } from "./action.tsx";
import type { Start } from "./frame.tsx";
// oxlint-disable-next-line import/default -- Vite returns the URL of the standalone script.
import frameUrl from "./frame.tsx?worker&url";

const route = getRouteApi("/studio/own/$page");
const words = inLanguages({
  en: {
    standard: "Standard view",
    invalid: "The page sent an invalid query. Check the filters and try again.",
    failed: "The site's page couldn't load. You can still use the rest of Studio.",
  },
  fr: {
    standard: "Vue standard",
    invalid: "La requête de la page est incorrecte. Vérifiez les filtres et réessayez.",
    failed: "La page du site n'a pas pu se charger. Le reste de Studio reste disponible.",
  },
});

const message = z.discriminatedUnion("kind", [
  actionRequest,
  z.object({ kind: z.literal("size"), height: z.number() }),
  z.object({ kind: z.literal("failed") }),
  z.object({ kind: z.literal("open"), collection: z.string(), id: z.string() }),
  z.object({
    kind: z.enum(["query", "module"]),
    key: z.string(),
    input: z.record(z.string(), z.json()),
  }),
]);

async function loadFrame() {
  const response = await fetch(frameUrl);
  if (!response.ok) throw new Error(response.statusText);
  const frame = await response.text();
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
  const css = rules
    .filter((rule) => !(rule instanceof CSSFontFaceRule))
    .map((rule) => rule.cssText)
    .join("\n");
  return { frame, css, fonts: await loadFonts(rules) };
}

/** The font files that Studio itself uses now. The frame can't ask for any, so it gets their bytes. */
async function loadFonts(rules: readonly CSSRule[]) {
  await document.fonts.ready;
  const inUse = new Set(
    [...document.fonts].filter(({ status }) => status === "loaded").map((one) => one.unicodeRange),
  );
  const faces = rules
    .filter((rule) => rule instanceof CSSFontFaceRule)
    .filter(({ style }) => inUse.has(style.getPropertyValue("unicode-range")));
  return Promise.all(
    faces.map(async ({ style, parentStyleSheet }) => {
      const [, file = ""] = /url\("?([^")]+)/u.exec(style.getPropertyValue("src")) ?? [];
      const response = await fetch(new URL(file, parentStyleSheet?.href ?? location.href));
      if (!response.ok) throw new Error(response.statusText);
      return {
        family: style.getPropertyValue("font-family").replaceAll('"', ""),
        weight: style.getPropertyValue("font-weight"),
        unicodeRange: style.getPropertyValue("unicode-range"),
        bytes: await response.arrayBuffer(),
      };
    }),
  );
}

async function load(client: QueryClient, name: string) {
  const [code, frame] = await Promise.all([
    api.call("studio.page", { name }),
    client.query({ queryKey: ["studio.frame"], queryFn: loadFrame, staleTime: "static" }),
  ]);
  return { code, ...frame };
}

export function OwnPage() {
  const { page } = route.useParams();
  return <SitePage name={page} />;
}

function listOf({ page, link }: MenuItem) {
  if (page === "orders") return "orders.list";
  if (page === "payments") return "money.payments";
  if (page === "people") return "accounts";
  return link.params?.["collection"];
}

export function SitePage({ name, replaces }: { name: string; replaces?: MenuItem }) {
  const text = useWords(words);
  const list = replaces && listOf(replaces);
  useEffect(() => {
    if (list) forgetWay(list);
  }, [list]);
  const { pages } = useSite();
  const page = pages.find((one) => one.name === name);
  const query = useQuery({
    queryKey: ["studio.page", name],
    queryFn: ({ client }) => load(client, name),
    enabled: page !== undefined,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const language = useWords({ en: "en", fr: "fr" } as const);
  const scheme = useColorScheme().resolved;
  const { permissions } = useMe();
  if (!page) return <NotFound />;
  const title = typeof page.label === "string" ? page.label : page.label[language];
  const standard = replaces && <Link {...linkTo(replaces)} search={{ standard: true }} />;
  return (
    <Page title={title} actions={standard ? [{ label: text.standard, link: standard }] : []}>
      <Loaded from={query}>
        {(data) => (
          <Frame
            key={JSON.stringify([name, language, scheme, permissions, data.code])}
            {...{ data, title, name, language, scheme }}
            retry={query.refetch}
          />
        )}
      </Loaded>
    </Page>
  );
}

interface FrameProps {
  data: Awaited<ReturnType<typeof load>>;
  title: string;
  name: string;
  language: Start["language"];
  scheme: string;
  retry: () => Promise<{ error: Error | null }>;
}

function Frame({ data, title, name, language, scheme, retry }: FrameProps) {
  const site = useSite();
  const me = useMe();
  const { language: locale, texts } = useUi();
  const text = useWords(words);
  const navigate = useNavigate();
  const [action, setAction] = useState<ActionRequest>();
  const [failed, setFailed] = useState(false);
  const channel = useRef<MessagePort | null>(null);
  useEffect(() => () => channel.current?.close(), []);
  const fail = () => {
    channel.current?.close();
    setAction(undefined);
    setFailed(true);
  };
  const receive = ({ data: value, ports }: MessageEvent<unknown>) => {
    const parsed = message.safeParse(value);
    if (!parsed.success) {
      ports[0]?.postMessage({ error: text.invalid });
      return;
    }
    const request = parsed.data;
    if (request.kind === "failed") return fail();
    if (request.kind === "size") {
      setHeight(Math.max(1, Math.min(100_000, request.height)));
      return;
    }
    if (request.kind === "action") {
      setAction((current) => current ?? request);
      return;
    }
    if (request.kind === "open") {
      const collection = site.collections.find((one) => one.name === request.collection);
      if (collection && (collection.made === "records" || collection.made === "form"))
        navigate(linkToRecord(collection, request.id)).catch(reportError);
      return;
    }
    const [port] = ports;
    if (!port) return;
    const { key, input } = request;
    const [owner] = name.split("/");
    const call = request.kind === "module" && name.includes("/") ? `${owner}.${key}` : key;
    if (
      call !== "records.list" &&
      call !== "content.list" &&
      call !== "reports.run" &&
      !(name.includes("/") && call.startsWith(`${owner}.`))
    ) {
      port.postMessage({ error: text.invalid });
      return;
    }
    api.pageQuery(name, call, input).then(
      (ok) => port.postMessage({ ok }),
      (error: Error) => port.postMessage({ error: error.message }),
    );
  };
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (height !== undefined) return undefined;
    const timeout = setTimeout(fail, 15_000);
    return () => clearTimeout(timeout);
  }, [height]);
  if (failed)
    return (
      <Empty
        title={text.failed}
        action={{
          label: texts.tryAgain,
          onAction: async () => {
            await retry();
            setFailed(false);
            channel.current = null;
            setHeight(undefined);
          },
        }}
      />
    );
  return (
    <>
      <iframe
        title={title}
        className="block w-full border-0"
        height={height ?? 240}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src="/studio/page-frame"
        onLoad={({ currentTarget }) => {
          if (channel.current) return fail();
          const { port1, port2 } = new MessageChannel();
          channel.current = port1;
          port1.onmessage = receive;
          const start = {
            ...data,
            language,
            locale,
            scheme,
            timeZone: site.timeZone,
            name: me.name,
            permissions: me.permissions,
            firstLanguage: site.languages[0],
            collections: Object.fromEntries(
              site.collections.map(({ name, made }) => [
                name,
                made === "records" || made === "form" ? "records.list" : "content.list",
              ]),
            ),
          } satisfies Start;
          currentTarget.contentWindow?.postMessage(start, "*", [port2]);
        }}
      />
      {action && (
        <RequestedAction
          request={action}
          onClose={() => {
            setAction(undefined);
            channel.current?.postMessage("refresh");
          }}
        />
      )}
    </>
  );
}
