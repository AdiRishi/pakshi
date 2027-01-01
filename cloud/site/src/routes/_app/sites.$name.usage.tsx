import { createFileRoute } from "@tanstack/react-router";

import { openProjectCapacity } from "../../pages/project-limits";
import { openSiteUsage } from "../../pages/usage";
import { compare, period } from "../../screens/usage/period";
import { SiteUsage } from "../../screens/usage/usage";

export const Route = createFileRoute("/_app/sites/$name/usage")({
  validateSearch: period,
  loaderDeps: compare,
  loader: ({ params, deps }) =>
    Promise.all([openSiteUsage({ ...params, ...deps }), openProjectCapacity(params)]),
  gcTime: 0,
  component: SiteUsage,
});
