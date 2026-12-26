import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { donate, openAppeal } from "../donating";

export const Route = createFileRoute("/donate")({ loader: () => openAppeal(), component: Donate });

function Donate() {
  return (
    <main>
      <h1>{Route.useLoaderData().headline}</h1>
      <ActionForm action={donate}>
        {(form) => (
          <>
            <input {...form.field("gift")} aria-label="Pounds" />
            {form.errors.gift}
            <label>
              <input {...form.field("monthly")} /> Every month
            </label>
            <button disabled={form.pending}>Donate</button>
          </>
        )}
      </ActionForm>
    </main>
  );
}
