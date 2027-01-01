import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

async function askToDelete(path: string, join: "app" | "anyone") {
  const ines = { ...student, ...(join === "app" && { userId: "app-1" }) };
  const lou = {
    ...student,
    id: "lou",
    name: "Lou",
    email: "lou@example.test",
    ...(join === "app" && { userId: "app-2" }),
  };
  const accounts = { ...school.accounts, join, hasMemberships: true };
  renderStudio(path, ({ call }) => {
    switch (call) {
      case "studio.open":
        return Response.json({ ok: { ...school, accounts } satisfies Answer<"studio.open"> });
      case "accounts.open":
        return Response.json({
          ok: {
            ...ines,
            version: "1",
            sameMailbox: [],
            joinedAt: 1,
            invitedAt: null,
            hasSignedIn: true,
          } satisfies Answer<"accounts.open">,
        });
      case "accounts.list":
        return Response.json({
          ok: {
            items: [ines, lou],
            nextCursor: null,
            total: 2,
            seen: "review",
          } satisfies Answer<"accounts.list">,
        });
      default:
        return schoolResponse(call);
    }
  });
  if (path === "people") {
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select all on this page" }, { timeout: 4000 }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Delete/u }));
  } else {
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }, { timeout: 4000 }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/u }));
  }
  const dialog = await screen.findByRole("alertdialog");
  const warning = dialog.textContent;
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  if (path === "people") fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
  return warning;
}

it.each(["people/ines", "people"])(
  "warns staff to end app sessions before deleting profiles on /%s",
  async (path) => {
    const warning = await askToDelete(path, "app");
    expect(warning).toContain("Pakshi profile");
    expect(warning).toMatch(/app.*sign-in/iu);
    expect(warning).toMatch(/disable.*sign-in/iu);
    expect(warning).toMatch(/end .*sessions/iu);
    expect(warning).toContain("new profile");
    expect(warning).toContain("refund");
    expect(warning).not.toMatch(/signs them out|signed out/iu);
  },
);

it.each(["people/ines", "people"])(
  "warns that deletion on /%s signs people out when Pakshi handles sign-in",
  async (path) => {
    const warning = await askToDelete(path, "anyone");
    expect(warning).toMatch(/signs them out|signed out/iu);
    expect(warning).not.toMatch(/\bapp\b/iu);
  },
);

it("requests access for all matching accounts except the unchecked person", async () => {
  const filters = JSON.stringify({ hasAccount: { choices: ["true"] } });
  const people = [
    { ...student, id: "asha", name: "Asha", email: null, hasAccount: false },
    student,
    ...Array.from({ length: 124 }, (_, index) => ({
      ...student,
      id: `pupil-${index}`,
      name: `Pupil ${index}`,
      email: `pupil-${index}@example.test`,
    })),
  ];
  let sent: unknown;
  let done = 0;
  renderStudio<"accounts.list" | "access.give" | "entries.find" | "staff.me" | "studio.open">(
    `people?filters=${encodeURIComponent(filters)}`,
    (request) => {
      switch (request.call) {
        case "accounts.list": {
          const { where, limit = 50 } = request.input;
          const matches = people.filter(
            ({ hasAccount }) => where?.hasAccount === undefined || hasAccount === where.hasAccount,
          );
          return Response.json({
            ok: {
              items: matches.slice(0, limit),
              nextCursor: matches.length > limit ? "more" : null,
              total: matches.length,
              seen: "review",
            } satisfies Answer<"accounts.list">,
          });
        }
        case "entries.find":
          return Response.json({ ok: [{ id: "clay", title: "Ceramics" }] });
        case "access.give":
          sent ??= request;
          done = Math.min(done + 20, 124);
          return Response.json({ ok: { done, left: 124 - done, added: 0, refused: [] } });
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
  fireEvent.click(within(dialog).getByRole("button", { name: "Give access" }));
  await vi.waitFor(() =>
    expect(sent).toMatchObject({
      input: { opens: { classes: "clay" }, until: null },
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

it("refreshes People after a partial deletion on a scoped site", async () => {
  const other = { ...student, id: "asha", name: "Asha", email: "asha@example.test" };
  let items = [student, other];
  renderStudio<"accounts.list" | "accounts.delete" | "staff.me" | "studio.open">(
    "people",
    ({ call }) => {
      switch (call) {
        case "staff.me":
          return Response.json({
            ok: { ...member, permissions: ["people.read", "people.edit"], accessRevision: "1" },
          });
        case "accounts.list":
          return Response.json({
            ok: {
              items,
              nextCursor: null,
              total: items.length,
              seen: "people",
            } satisfies Answer<"accounts.list">,
          });
        case "accounts.delete":
          items = [student];
          return Response.json({
            ok: {
              done: 1,
              left: 0,
              added: 0,
              refused: [
                { id: "ines", name: "Ines", message: "An order is still open.", isHalfway: false },
              ],
            },
          });
        default:
          return schoolResponse(call);
      }
    },
  );
  fireEvent.click(
    await screen.findByRole("checkbox", { name: "Select all on this page" }, { timeout: 4000 }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Delete 2" }));
  await screen.findByText(/An order is still open/);
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Select Asha" })).toBeNull());
  screen.getByRole("checkbox", { name: "Select Ines" });
});

it("doesn't call a given class gone while its name is on the way", async () => {
  const name = Promise.withResolvers<void>();
  const held = {
    accountId: "ines",
    collection: "classes",
    opens: "clay",
    because: "gift",
  } as const;
  renderStudio<"accounts.open" | "access.list" | "entries.titles" | "staff.me" | "studio.open">(
    "people/ines",
    async ({ call }) => {
      switch (call) {
        case "accounts.open":
          return Response.json({
            ok: {
              ...student,
              version: "1",
              sameMailbox: [],
              joinedAt: 1,
              invitedAt: null,
              hasSignedIn: true,
            } satisfies Answer<"accounts.open">,
          });
        case "studio.open":
          return Response.json({
            ok: {
              ...school,
              collections: [
                {
                  name: "classes",
                  label: "Classes",
                  made: "records",
                  fields: {},
                  columns: [],
                  can: { create: false },
                },
              ],
            },
          });
        case "access.list":
          return Response.json({ ok: [{ ...held, since: 1, until: null, through: null }] });
        case "entries.titles":
          await name.promise;
          return Response.json({ ok: [{ collection: "classes", id: "clay", title: "Ceramics" }] });
        default:
          return schoolResponse(call);
      }
    },
  );
  const given = await screen.findByRole("list", { name: "What they can open" }, { timeout: 4000 });
  expect(given.textContent).toContain("Classes");
  expect(given.textContent).not.toContain("Not there any more");
  name.resolve();
  await within(given).findByText(/Ceramics/u);
});
