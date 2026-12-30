import { createFileRoute } from "@tanstack/react-router";

import { openSiteGrants } from "../../pages/people";
import { SiteAccess } from "../../screens/people/site-access";

export const Route = createFileRoute("/_app/organizations/$id_/permissions/$name")({
  loader: ({ params: { name } }) => openSiteGrants({ name }),
  component: SiteAccess,
});
