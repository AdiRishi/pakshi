import { createFileRoute } from "@tanstack/react-router";

import { connection } from "../../command/connection";
import { openComputers, openProjectConnection } from "../../pages/frame";
import { Connect, NoSite } from "../../screens/account/connect";

export const Route = createFileRoute("/_app/connect")({
  validateSearch: connection.catch({ request: "", computer: "" }),
  loaderDeps: ({ search: { project, computer } }) => ({ project, computer }),
  loader: async ({ deps: { project, computer } }) => {
    if (project === undefined) return null;
    const [target, { computers }] = await Promise.all([
      openProjectConnection({ project }),
      openComputers(),
    ]);
    const hasAccountLogin = computers.some(
      (login) => login.computer === computer && login.grant === null,
    );
    return { target, hasAccountLogin };
  },
  component: Connect,
  notFoundComponent: NoSite,
});
