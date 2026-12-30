import { createFileRoute } from "@tanstack/react-router";

import { openOrganization } from "../../pages/people";
import { Organization } from "../../screens/people/organization";

export const Route = createFileRoute("/_app/organizations/$id")({
  loader: ({ params }) => openOrganization(params),
  component: Organization,
});
