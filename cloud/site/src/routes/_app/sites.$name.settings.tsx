import { createFileRoute } from "@tanstack/react-router";

import { openSettings } from "../../pages/settings";
import { Settings } from "../../screens/site/settings";

export const Route = createFileRoute("/_app/sites/$name/settings")({
  loader: ({ params }) => openSettings(params),
  component: Settings,
});
