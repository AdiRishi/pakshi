import { createFileRoute } from "@tanstack/react-router";

import { connection } from "../../command/connection";
import { Connect } from "../../screens/account/connect";

export const Route = createFileRoute("/_app/connect")({
  validateSearch: connection.catch({ request: "", computer: "" }),
  component: Connect,
});
