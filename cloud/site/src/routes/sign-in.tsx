import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "pakshi/react";

import { organization } from "../organization";

export const Route = createFileRoute("/sign-in")({
  head: () => ({ meta: [{ title: "Sign in | Pakshi Cloud" }] }),
  component: () => (
    <main className="page py-10 sm:py-14">
      <h1>Open your projects</h1>
      <p className="text-muted mt-4 mb-7 max-w-lg">
        This is for the people of {organization.name}, and for whoever they have invited. Use your
        address there, or the one that got the invitation.
      </p>
      <div className="max-w-md">
        <SignIn />
      </div>
    </main>
  ),
});
