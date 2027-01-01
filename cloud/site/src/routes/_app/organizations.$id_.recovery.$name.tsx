import { createFileRoute } from "@tanstack/react-router";

import { openRecovery } from "../../pages/succession";
import { Recovery } from "../../screens/people/recovery";

export const Route = createFileRoute("/_app/organizations/$id_/recovery/$name")({
  loader: ({ params: { name } }) => openRecovery({ name, operator: false }),
  gcTime: 0,
  component: RecoveryPage,
});

function RecoveryPage() {
  const data = Route.useLoaderData();
  return <Recovery key={data.projectId} data={data} />;
}
