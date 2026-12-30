import { createFileRoute } from "@tanstack/react-router";

import { openOrganizations } from "../../pages/people";
import { Organizations } from "../../screens/people/organizations";

export const Route = createFileRoute("/_app/organizations/")({
  loader: () => openOrganizations(),
  component: Organizations,
});
