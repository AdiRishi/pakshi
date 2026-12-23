import { createFileRoute, redirect } from "@tanstack/react-router";

import { PrivateWalks, PrivateWalksUnavailable } from "../../components/private-walks";
import { defaultLocale } from "../../locale";
import { getPrivateWalks, privateWalksHead } from "../../private-walks";

export const Route = createFileRoute("/$locale/private-walks")({
  beforeLoad: ({ context: { locale } }) => {
    if (locale === defaultLocale) throw redirect({ to: "/", statusCode: 308 });
  },
  loader: async ({ context: { locale } }) => ({ locale, ...(await getPrivateWalks()) }),
  head: ({ loaderData }) =>
    loaderData ? privateWalksHead(loaderData.locale, loaderData.origin) : {},
  component: PrivateWalksPage,
  errorComponent: Unavailable,
});

function PrivateWalksPage() {
  const { form, locale } = Route.useLoaderData();
  return <PrivateWalks form={form} locale={locale} />;
}

function Unavailable() {
  const { locale } = Route.useRouteContext();
  return <PrivateWalksUnavailable locale={locale} />;
}
