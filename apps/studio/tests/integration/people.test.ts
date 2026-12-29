import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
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

function schoolResponse(call: string) {
  if (call === "staff.me")
    return Response.json({ ok: { ...member, permissions: ["people.read", "people.edit"] } });
  return Response.json({ ok: call === "studio.open" ? school : [] });
}

it("shows and grants access only to the selected accounts, excluding unchecked people", async () => {
  const filters = JSON.stringify({ hasAccount: { choices: ["true"] } });
  let sent: unknown;
  renderStudio<"accounts.list" | "access.give" | "entries.find" | "staff.me" | "studio.open">(
    `people?filters=${encodeURIComponent(filters)}`,
    (request) => {
      switch (request.call) {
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
          return schoolResponse(request.call);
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

it("only allows the original group change to be retried after a lost reply", async () => {
  const wholesale = { id: "wholesale", name: "Wholesale" };
  const retail = { id: "retail", name: "Retail" };
  const choir = { id: "choir", name: "Choir" };
  const alumni = { id: "alumni", name: "Alumni" };
  let first: Question<"groups.change"> | undefined;
  let retry: Question<"groups.change"> | undefined;
  renderStudio<"accounts.open" | "groups.list" | "groups.change" | "staff.me" | "studio.open">(
    "people/ines",
    ({ call, input }) => {
      switch (call) {
        case "accounts.open":
          return Response.json({
            ok: {
              ...student,
              version: "1",
              sameMailbox: [],
              joinedAt: null,
              invitedAt: null,
              hasSignedIn: false,
              groups: first ? [retail, choir, alumni] : [wholesale],
            } satisfies Answer<"accounts.open">,
          });
        case "groups.list":
          return Response.json({
            ok: (first ? [retail, wholesale, choir, alumni] : [retail, wholesale, choir]).map(
              (group) => ({ ...group, people: 1 }),
            ),
          });
        case "groups.change":
          if (!first) {
            first = input;
            throw new TypeError("Lost reply");
          }
          retry = input;
          return Response.json({ ok: null });
        default:
          return schoolResponse(call);
      }
    },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Change…" }, { timeout: 4000 }));
  const dialog = within(await screen.findByRole("dialog"));
  const oldGroup = await dialog.findByRole("checkbox", { name: wholesale.name });
  fireEvent.click(oldGroup);
  fireEvent.click(dialog.getByRole("checkbox", { name: retail.name }));
  fireEvent.input(dialog.getByRole("textbox"), { target: { value: alumni.name } });
  const save = dialog.getByRole("button", { name: "Save" });
  fireEvent.click(save);
  await dialog.findByRole("alert");
  expect(dialog.queryByRole("checkbox", { name: alumni.name })).toBeNull();
  fireEvent.click(oldGroup);
  expect(oldGroup.getAttribute("aria-checked")).toBe("false");
  expect(dialog.getByRole("textbox").matches(":disabled")).toBe(true);
  fireEvent.click(save);
  await screen.findByRole("link", { name: choir.name });
  expect(first).toMatchObject({
    id: "ines",
    join: ["retail"],
    leave: ["wholesale"],
    create: { name: "Alumni", once: expect.any(String) },
  });
  expect(retry).toEqual(first);
});
