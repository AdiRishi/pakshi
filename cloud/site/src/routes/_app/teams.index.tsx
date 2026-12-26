import { createFileRoute } from "@tanstack/react-router";

import { OwnTeams } from "../../screens/people/teams";

export const Route = createFileRoute("/_app/teams/")({
  component: OwnTeams,
});
