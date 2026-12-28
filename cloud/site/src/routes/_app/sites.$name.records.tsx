import { createFileRoute } from "@tanstack/react-router";

import { Records } from "../../screens/site/records";

export const Route = createFileRoute("/_app/sites/$name/records")({
  component: Records,
});
