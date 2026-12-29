import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { Answer } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

const school = {
  ...site,
  shop: null,
  accounts: {
    join: "anyone",
    fields: {},
    required: [],
    filters: [],
    hasMemberships: false,
    opens: [{ collection: "classes", label: "Classes" }],
  },
} satisfies Answer<"studio.open">;

const student = {
  id: "ines",
  name: "Ines",
  email: "ines@example.test",
  phone: null,
  language: null,
  createdAt: 1,
  blockedAt: null,
  hasAccount: true,
  values: {},
  groups: [],
} satisfies Answer<"accounts.list">["items"][number];

it("reviews and gifts access only to the matching accounts minus the exception", async () => {
  const filters = JSON.stringify({ hasAccount: { choices: ["true"] } });
  let sent: unknown;
  renderStudio<"staff.me" | "studio.open" | "accounts.list" | "access.give" | "entries.find">(
    `people?filters=${encodeURIComponent(filters)}`,
    (request) => {
      switch (request.call) {
        case "staff.me":
          return Response.json({ ok: { ...member, permissions: ["people.read", "people.edit"] } });
        case "studio.open":
          return Response.json({ ok: school });
        case "accounts.list": {
          const accounts = request.input.where?.hasAccount === true;
          const items = accounts
            ? [student, { ...student, id: "ravi", name: "Ravi" }]
            : [{ ...student, id: "asha", name: "Asha", hasAccount: false }];
          return Response.json({
            ok: {
              items,
              nextCursor: accounts ? "more" : null,
              total: accounts ? 125 : 1,
              seen: "review",
            },
          });
        }
        case "entries.find":
          return Response.json({ ok: [{ id: "clay", title: "Ceramics" }] });
        case "access.give":
          sent = request;
          return Response.json({ ok: { done: 124, left: 0, added: 0, refused: [] } });
        default:
          return Response.json({ ok: [] });
      }
    },
  );

  fireEvent.click(
    await screen.findByRole("checkbox", { name: "Select all on this page" }, { timeout: 4000 }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Select all 125" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Ines" }));
  fireEvent.click(screen.getByRole("button", { name: /Give access/ }));
  const dialog = await screen.findByRole("dialog", { name: /124/ });
  fireEvent.click(within(dialog).getByRole("combobox"));
  fireEvent.click(await screen.findByRole("option", { name: "Ceramics" }));
  expect(dialog.textContent).not.toContain("Asha");
  fireEvent.click(within(dialog).getByRole("button", { name: "Give access" }));
  await vi.waitFor(() =>
    expect(sent).toMatchObject({
      input: { opens: { classes: "clay" } },
      many: {
        selection: {
          list: { where: { hasAccount: true } },
          total: 125,
          seen: "review",
          except: ["ines"],
        },
      },
    }),
  );
});
