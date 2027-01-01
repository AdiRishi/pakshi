import { createFileRoute } from "@tanstack/react-router";

import { openSite } from "../../pages/site";
import { SiteFrame } from "../../screens/site/frame";

export const Route = createFileRoute("/_app/sites/$name")({
  loader: ({ params }) => openSite(params),
  // Somebody may have deployed from a terminal since. Otherwise a click on a tab keeps the old state.
  shouldReload: true,
  // Otherwise the next site opens with what somebody did on the last one.
  remountDeps: ({ params }) => params,
  component: SiteFrame,
});
