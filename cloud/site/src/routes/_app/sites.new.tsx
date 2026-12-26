import { createFileRoute } from "@tanstack/react-router";

import { openNewSite } from "../../pages/sites";
import { NewSite } from "../../screens/sites/new";

export const Route = createFileRoute("/_app/sites/new")({
  loader: () => openNewSite(),
  component: NewSite,
});
