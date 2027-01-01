import { createFileRoute } from "@tanstack/react-router";

import { readProjectLimits } from "../../pages/project-limits";
import { openInstallationUsage } from "../../pages/usage";
import { compare, period } from "../../screens/usage/period";
import { InstallationUsage } from "../../screens/usage/usage";

export const Route = createFileRoute("/_app/installation_/usage")({
  validateSearch: period,
  loaderDeps: compare,
  loader: ({ deps }) =>
    Promise.all([openInstallationUsage({ ...deps, cursor: null }), readProjectLimits()]),
  gcTime: 0,
  component: InstallationUsage,
});
