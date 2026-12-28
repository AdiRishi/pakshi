import { createFileRoute } from "@tanstack/react-router";

import { openPeople } from "../../pages/people";
import { listAddress } from "../../screens/frame/list-view";
import { People } from "../../screens/people/list";

export const Route = createFileRoute("/_app/people/")({
  validateSearch: listAddress,
  loader: () => openPeople(),
  component: People,
});
