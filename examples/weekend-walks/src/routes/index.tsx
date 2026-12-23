import { createFileRoute } from "@tanstack/react-router";

import { PrivateWalks, PrivateWalksUnavailable } from "../components/private-walks";
import { defaultLocale } from "../locale";
import { getPrivateWalks, privateWalksHead } from "../private-walks";

export const Route = createFileRoute("/")({
  loader: () => getPrivateWalks(),
  head: ({ loaderData }) => privateWalksHead(defaultLocale, loaderData?.origin),
  component: () => <PrivateWalks form={Route.useLoaderData().form} locale={defaultLocale} />,
  errorComponent: () => <PrivateWalksUnavailable locale={defaultLocale} />,
});
