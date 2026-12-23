import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

import { type Locale, defaultLocale, locales } from "./locale";
import { messages } from "./messages";

export const getPrivateWalks = createServerFn().handler(async ({ context }) => ({
  form: await context.site.forms.get("group-enquiry"),
  origin: getRequestUrl().origin,
}));

export function privateWalksHead(locale: Locale, origin: string | undefined) {
  const t = messages[locale];
  const title = `${t.planWalk} | Weekend Walks`;
  const meta = [{ title }, { name: "description", content: t.planWalkIntro }];
  if (!origin) return { meta };
  const url = (to: Locale) =>
    to === defaultLocale ? `${origin}/` : `${origin}/${to}/private-walks`;
  return {
    meta: [
      ...meta,
      { property: "og:title", content: title },
      { property: "og:description", content: t.planWalkIntro },
      { property: "og:type", content: "website" },
      { property: "og:url", content: url(locale) },
    ],
    links: [
      { rel: "canonical", href: url(locale) },
      ...locales.map((other) => ({ rel: "alternate", hrefLang: other, href: url(other) })),
      { rel: "alternate", hrefLang: "x-default", href: url(defaultLocale) },
    ],
  };
}
