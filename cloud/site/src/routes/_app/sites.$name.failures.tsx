import { createFileRoute } from "@tanstack/react-router";

import { Failures } from "../../screens/site/failures";

export const Route = createFileRoute("/_app/sites/$name/failures")({
  component: Failures,
});
