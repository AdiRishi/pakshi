import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, RichText } from "pakshi/react";

import { buyMembership, openMembership } from "../buying";

export const Route = createFileRoute("/membership")({
  loader: () => openMembership(),
  component: Membership,
});

function Membership() {
  const { title, pitch, pricePerYear } = Route.useLoaderData();
  return (
    <main>
      <h1>{title}</h1>
      {pitch && <RichText value={pitch} />}
      {pricePerYear && (
        <ActionForm action={buyMembership}>
          {(form) => <button disabled={form.pending}>Join for {pricePerYear.text} a year</button>}
        </ActionForm>
      )}
    </main>
  );
}
