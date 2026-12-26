import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { listReferrals, refer } from "../referrals";

export const Route = createFileRoute("/")({ loader: () => listReferrals(), component: Referrals });

function Referrals() {
  const { school, referrals } = Route.useLoaderData();
  return (
    <main>
      <h1>{school}</h1>
      <ActionForm action={refer}>
        {(form) => (
          <>
            <input {...form.field("family")} aria-label="Family name" />
            <input {...form.field("people")} aria-label="People" />
            <textarea {...form.field("needs")} aria-label="Allergies and other needs" />
            <button disabled={form.pending}>Refer this family</button>
          </>
        )}
      </ActionForm>
      <ul>
        {referrals.map(({ id, family, status, createdAt }) => (
          <li key={id}>
            {family}: {status}, sent on {createdAt.toLocaleDateString("en-GB")}
          </li>
        ))}
      </ul>
    </main>
  );
}
