import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const owner = {
  ...member,
  id: "jules",
  name: "Jules",
  email: "jules@example.test",
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit", "orders.read"],
};
const roles: Answer<"staff.roles"> = {
  studio: {},
  roles: [
    { ...owner.role, help: null, can: [], lost: [], people: 1 },
    { ...member.role, help: null, can: ["orders.read"], lost: [], people: 2 },
    { id: "backup", label: "Backup", help: null, can: ["orders.read"], lost: [], people: 0 },
  ],
  permissions: [
    { name: "orders.read", label: "Read orders", comesWith: [] },
    { name: "rehearsals/bookings.approve", label: "Approve rehearsals", comesWith: [] },
  ],
};

function open(path: string, team: Promise<Response>) {
  renderStudio(path, ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: owner });
      case "studio.open":
        return Response.json({ ok: site });
      case "staff.roles":
        return Response.json({ ok: roles });
      case "staff.list":
        return team;
      default:
        return Response.json({ ok: [] });
    }
  });
}

it("keeps the affected count in the editor and save warning if names fail to load", async () => {
  const team = Promise.withResolvers<Response>();
  open("settings/roles/office", team.promise);
  const name = await screen.findByRole("textbox", { name: "Name" }, { timeout: 4000 });
  expect(screen.getByText(/2 people have this role/u)).toBeTruthy();
  fireEvent.input(name, { target: { value: "Front office" } });
  await screen.findByText(/2 people.*as soon as you save/u);
  team.resolve(Response.json({ refused: { code: "condition", message: "Try later." } }));
  await screen.findByText(/Names unavailable/u);
  expect(screen.getByText(/2 people.*as soon as you save/u)).toBeTruthy();
  expect(screen.queryByText(/Nobody has this role/u)).toBeNull();
});

it("distinguishes an empty role from a member and an invitation while names load", async () => {
  const team = Promise.withResolvers<Response>();
  open("settings/roles", team.promise);
  const list = await screen.findByRole("list", { name: "Roles" }, { timeout: 4000 });
  expect(within(list).getByText("2 people")).toBeTruthy();
  expect(within(list).getByText("Nobody")).toBeTruthy();
  team.resolve(
    Response.json({
      ok: {
        members: [owner, member],
        invitations: [
          {
            id: "lee",
            email: "lee@example.test",
            role: member.role,
            expiresAt: Date.now() + 60_000,
          },
        ],
        isAppRequired: false,
      } satisfies Answer<"staff.list">,
    }),
  );
  expect(await within(list).findByText("Mira, lee@example.test")).toBeTruthy();
});

it("offers the extension's approval label without adding it to an existing role", async () => {
  open("settings/roles/backup", Promise.resolve(Response.json({ ok: [] })));
  const approval = await screen.findByRole(
    "checkbox",
    { name: "Approve rehearsals" },
    { timeout: 4000 },
  );
  expect(approval.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(approval);
  expect(approval.getAttribute("aria-checked")).toBe("true");
});
