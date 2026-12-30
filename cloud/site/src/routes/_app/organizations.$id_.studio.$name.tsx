import { createFileRoute } from "@tanstack/react-router";

import { openStudioSetup } from "../../pages/site";
import { FirstOwner } from "../../screens/people/first-owner";

export const Route = createFileRoute("/_app/organizations/$id_/studio/$name")({
  loader: ({ params: { name } }) => openStudioSetup({ name }),
  component: FirstOwner,
});
