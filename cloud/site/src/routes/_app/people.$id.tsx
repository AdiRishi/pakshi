import { createFileRoute } from "@tanstack/react-router";

import { openOne } from "../../pages/people";
import { Person } from "../../screens/people/person";

export const Route = createFileRoute("/_app/people/$id")({
  loader: ({ params }) => openOne(params),
  component: Person,
});
