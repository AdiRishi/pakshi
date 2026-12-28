import { createFileRoute } from "@tanstack/react-router";

import { Previews } from "../../screens/site/previews";

export const Route = createFileRoute("/_app/sites/$name/previews")({
  component: Previews,
});
