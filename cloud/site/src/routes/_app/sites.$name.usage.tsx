import { createFileRoute } from "@tanstack/react-router";

import { openSiteUsage } from "../../pages/usage";
import { compare, period } from "../../screens/usage/period";
import { SiteUsage } from "../../screens/usage/usage";

export const Route = createFileRoute("/_app/sites/$name/usage")({
  validateSearch: period,
  loaderDeps: compare,
  loader: ({ params, deps }) => openSiteUsage({ ...params, ...deps }),
  gcTime: 0,
  component: SiteUsage,
});
