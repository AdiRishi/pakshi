import { createFileRoute } from "@tanstack/react-router";
import { Payment } from "pakshi/react";

export const Route = createFileRoute("/pay")({
  head: () => ({ meta: [{ title: "Pay | Asha’s Music Room" }] }),
  component: () => (
    <main className="page py-12">
      <h1 className="mb-8">Nearly there</h1>
      <div className="from-pakshi">
        <Payment />
      </div>
    </main>
  ),
});
