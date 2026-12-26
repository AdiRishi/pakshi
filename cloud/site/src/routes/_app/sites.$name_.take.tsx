import { createFileRoute } from "@tanstack/react-router";

import { openOffer } from "../../pages/site";
import { Take } from "../../screens/site/take";

export const Route = createFileRoute("/_app/sites/$name_/take")({
  loader: ({ params }) => openOffer(params),
  component: Take,
});
