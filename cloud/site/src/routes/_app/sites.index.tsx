import { createFileRoute } from "@tanstack/react-router";

import { openSites } from "../../pages/sites";
import { Sites } from "../../screens/sites/list";

export const Route = createFileRoute("/_app/sites/")({
  loader: () => openSites(),
  component: Sites,
});
