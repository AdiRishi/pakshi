import { createFileRoute } from "@tanstack/react-router";

import { openDomains } from "../../pages/settings";
import { Domains } from "../../screens/site/domains";

export const Route = createFileRoute("/_app/sites/$name/domains")({
  loader: ({ params }) => openDomains(params),
  component: Domains,
});
