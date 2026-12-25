import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "pakshi/react";

export const Route = createFileRoute("/sign-in")({
  head: () => ({ meta: [{ title: "Sign in | Pakshi Cloud" }] }),
  component: () => (
    <main className="page py-10 sm:py-14">
      <h1>Open your projects</h1>
      <p className="text-muted mt-4 mb-7 max-w-lg">
        For now, only people who were invited can use Pakshi Cloud. Use the address that got the
        invitation.
      </p>
      <div className="max-w-md">
        <SignIn />
      </div>
    </main>
  ),
});
