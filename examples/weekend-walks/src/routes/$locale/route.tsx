import { Outlet, createFileRoute, notFound, useLocation } from "@tanstack/react-router";

import { Notice } from "../../components/notice";
import { SiteHeader } from "../../components/site-header";
import { isLocale } from "../../locale";
import { messages } from "../../messages";

export const Route = createFileRoute("/$locale")({
  beforeLoad: ({ params }) => {
    if (!isLocale(params.locale)) throw notFound();
    return { locale: params.locale };
  },
  component: Outlet,
  errorComponent: Unavailable,
});

function Unavailable() {
  const { locale } = Route.useRouteContext();
  const { pathname } = useLocation();
  const t = messages[locale];
  return (
    <main className="bg-foam min-h-svh">
      <SiteHeader locale={locale} />
      <Notice title={t.unavailable}>
        <a href={pathname} className="link">
          {t.retry}
        </a>
      </Notice>
    </main>
  );
}
