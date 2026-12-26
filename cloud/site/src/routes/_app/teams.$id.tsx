import { createFileRoute } from "@tanstack/react-router";

import { openTeam } from "../../pages/people";
import { Team } from "../../screens/people/team";

export const Route = createFileRoute("/_app/teams/$id")({
  loader: ({ params }) => openTeam(params),
  component: Team,
});
