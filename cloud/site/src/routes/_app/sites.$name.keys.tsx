import { createFileRoute } from "@tanstack/react-router";

import { openKeys } from "../../pages/settings";
import { Keys } from "../../screens/site/keys";

export const Route = createFileRoute("/_app/sites/$name/keys")({
  loader: ({ params }) => openKeys(params),
  component: Keys,
});
