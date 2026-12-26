import { createFileRoute } from "@tanstack/react-router";

import { Releases } from "../../screens/site/releases";

export const Route = createFileRoute("/_app/sites/$name/releases")({
  component: Releases,
});
