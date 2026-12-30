import { createFileRoute } from "@tanstack/react-router";

import { openSiteGrants } from "../../pages/people";
import { MemberAccess } from "../../screens/people/member-access";

export const Route = createFileRoute("/_app/organizations/$id_/permissions/$name_/$member")({
  loader: ({ params: { name } }) => openSiteGrants({ name }),
  component: MemberAccess,
});
