import { createFileRoute } from "@tanstack/react-router";

import { listAddress } from "../../screens/frame/list-view";
import { Activity } from "../../screens/installation/activity";

export const Route = createFileRoute("/_app/activity")({
  validateSearch: listAddress,
  component: Activity,
});
