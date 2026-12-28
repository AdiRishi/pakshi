import { createFileRoute } from "@tanstack/react-router";

import { openSites } from "../../pages/sites";
import { listAddress } from "../../screens/frame/list-view";
import { Sites } from "../../screens/sites/list";

export const Route = createFileRoute("/_app/sites/")({
  validateSearch: listAddress,
  loader: () => openSites(),
  component: Sites,
});
