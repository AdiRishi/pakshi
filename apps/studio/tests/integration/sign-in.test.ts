import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, api, Call } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

function reply({ call }: { call: Call | Parameters<typeof api.signIn>[0] }) {
  switch (call) {
    case "sign_in.read_site":
      return Response.json({ ok: { name: site.name } });
    case "sign_in.read_invitation":
      return Response.json({ ok: { email: member.email, role: member.role } });
    case "sign_in.read_password_link":
      return Response.json({ ok: { email: member.email } });
    case "sign_in.accept_invitation":
      return Response.json({ ok: null });
    case "sign_in.set_password":
      return Response.json({ ok: { needsCode: false } });
    case "staff.me":
      return Response.json({
        ok: { ...member, hasAuthenticator: false, permissions: ["orders.read"] },
      });
    case "studio.open":
      return Response.json({ ok: { ...site, timeZone: "Indian/Mauritius" } });
    case "attention.list":
      return Response.json({
        ok: [
          {
            section: "waiting",
            title: "Orders to send",
            count: 1,
            by: null,
            detail: "",
            at: Date.parse("2026-12-30T15:15:00Z"),
            opens: { place: "orders", show: "to_send" },
          },
        ] satisfies Answer<"attention.list">,
      });
    default:
      return Response.json({ ok: [] });
  }
}

it.each([
  ["invitation", "Get started"],
  ["new-password", "Save the password"],
])("shows the site time on Home immediately after following the %s link", async (path, submit) => {
  renderStudio(`${path}#link`, reply);
  const password = await screen.findByLabelText(/Choose a password/u);
  if (path === "invitation") {
    fireEvent.input(screen.getByLabelText(/Your name/u), { target: { value: member.name } });
  }
  fireEvent.input(password, { target: { value: "several words in a row" } });
  fireEvent.click(screen.getByRole("button", { name: submit }));

  const orders = await screen.findByRole("list", { name: "Waiting for you" });
  expect(orders.textContent).toContain("19:15");
});
