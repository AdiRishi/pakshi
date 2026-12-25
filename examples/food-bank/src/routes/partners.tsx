import { createFileRoute, Outlet } from "@tanstack/react-router";

import { DeskFrame } from "../components/desk-frame";

export const Route = createFileRoute("/partners")({
  component: () => (
    <DeskFrame title="Tamar Valley Food Bank">
      <Outlet />
    </DeskFrame>
  ),
});
