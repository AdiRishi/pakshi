import { createFileRoute } from "@tanstack/react-router";

import { openTeams } from "../../pages/people";
import { Teams } from "../../screens/people/teams";

export const Route = createFileRoute("/_app/teams/")({
  loader: () => openTeams(),
  component: Teams,
});
