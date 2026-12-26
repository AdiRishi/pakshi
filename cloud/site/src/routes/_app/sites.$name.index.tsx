import { createFileRoute } from "@tanstack/react-router";

import { Overview } from "../../screens/site/overview";

export const Route = createFileRoute("/_app/sites/$name/")({
  component: Overview,
});
