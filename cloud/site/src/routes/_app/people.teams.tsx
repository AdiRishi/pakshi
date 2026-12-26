import { createFileRoute } from "@tanstack/react-router";

import { openTeams } from "../../pages/people";
import { AllTeams } from "../../screens/people/teams";

export const Route = createFileRoute("/_app/people/teams")({
  loader: () => openTeams(),
  component: AllTeams,
});
