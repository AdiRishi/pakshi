import { createFileRoute } from "@tanstack/react-router";

import { openPeople } from "../../pages/people";
import { RemovedPeople } from "../../screens/people/removed";

export const Route = createFileRoute("/_app/people/removed")({
  loader: () => openPeople(),
  component: RemovedPeople,
});
