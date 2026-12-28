import { createFileRoute } from "@tanstack/react-router";

import { Secrets } from "../../screens/site/secrets";

export const Route = createFileRoute("/_app/sites/$name/secrets")({
  component: Secrets,
});
