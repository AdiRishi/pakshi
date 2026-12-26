import { createFileRoute } from "@tanstack/react-router";

import { openPeople } from "../../pages/people";
import { People } from "../../screens/people/list";

export const Route = createFileRoute("/_app/people/")({
  loader: () => openPeople(),
  component: People,
});
