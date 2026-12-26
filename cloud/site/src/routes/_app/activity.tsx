import { createFileRoute } from "@tanstack/react-router";

import { Activity } from "../../screens/installation/activity";

export const Route = createFileRoute("/_app/activity")({
  component: Activity,
});
