import { createFileRoute } from "@tanstack/react-router";

import { openInstallation } from "../../pages/installation";
import { Installation } from "../../screens/installation/installation";

export const Route = createFileRoute("/_app/installation")({
  loader: () => openInstallation(),
  component: Installation,
});
