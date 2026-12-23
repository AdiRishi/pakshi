import {
  HeadContent,
  Link,
  Outlet,
  Scripts,
  createRootRoute,
  useParams,
} from "@tanstack/react-router";

import { EnquiryProvider } from "../components/enquiry-form";
import { Notice } from "../components/notice";
import { SiteHeader } from "../components/site-header";
import { defaultLocale, isLocale } from "../locale";
import { messages } from "../messages";

import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: "Weekend Walks",
      },
    ],
    links: [
      {
        rel: "icon",
        href: "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
  component: () => (
    <EnquiryProvider>
      <Outlet />
    </EnquiryProvider>
  ),
  notFoundComponent: MissingPage,
});

function usePageLocale() {
  const { locale } = useParams({ strict: false });
  return locale && isLocale(locale) ? locale : defaultLocale;
}

function MissingPage() {
  const locale = usePageLocale();
  const t = messages[locale];
  return (
    <main className="bg-foam min-h-svh">
      <SiteHeader locale={locale} />
      <Notice title={t.pageNotFound}>
        <Link to="/$locale/walks" params={{ locale }} className="link">
          {t.seeCalendar}
        </Link>
      </Notice>
    </main>
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const locale = usePageLocale();
  return (
    <html lang={locale}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}

        <Scripts />
      </body>
    </html>
  );
}
