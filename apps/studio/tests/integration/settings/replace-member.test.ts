import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

type Replacement = Question<"staff.replace">;
const owner = {
  ...member,
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit"],
} satisfies Answer<"staff.me">;
const desk = { id: "desk", label: "Desk" };
const ana = {
  ...member,
  id: "ana",
  name: "Ana",
  email: "ana@example.test",
  role: desk,
  getsEmails: true,
};
const pending = {
  id: "pending",
  email: ana.email,
  role: desk,
  isReplacement: true,
  expiresAt: Date.UTC(2030, 0, 12),
} satisfies Answer<"staff.list">["invitations"][number];
const sydney = { directory: "branches", target: "syd", role: "manager" };
const perth = { directory: "branches", target: "per", role: "reader" };
const all = { directory: "branches", target: null, role: "reader" };
const titles = new Map([
  ["syd", "Sydney"],
  ["per", "Perth"],
]);
const link = "https://tea.example.test/studio/invitation#private";

function openTeam({
  assignments = [sydney, perth],
  invitation = false,
  me = owner,
  emailed = false,
  directories = [{ directory: "branches", collections: ["requests"] }],
}: {
  assignments?: Replacement["assignments"];
  invitation?: boolean;
  me?: Answer<"staff.me">;
  emailed?: boolean;
  directories?: Answer<"staff.assignments">["directories"];
} = {}) {
  const state = {
    assignments,
    revision: "one",
    cancelled: false,
    sent: new Array<Replacement>(),
  };
  const ordinary = {
    id: "lee",
    email: "lee@example.test",
    role: desk,
    expiresAt: pending.expiresAt,
  };
  renderStudio("settings/team", (request) => {
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: me });
      case "studio.open":
        return Response.json({ ok: site });
      case "staff.list":
        return Response.json({
          ok: {
            members: invitation ? [owner] : [owner, ana],
            invitations: invitation && !state.cancelled ? [ordinary, pending] : [ordinary],
            isAppRequired: false,
          } satisfies Answer<"staff.list">,
        });
      case "staff.roles":
        return Response.json({
          ok: {
            studio: {},
            permissions: [],
            roles: [
              desk,
              owner.role,
              { id: "manager", label: "Manager" },
              { id: "reader", label: "Reader" },
            ].map((role) => ({ ...role, help: null, can: [], lost: [], people: 1 })),
          } satisfies Answer<"staff.roles">,
        });
      case "staff.assignments":
        return Response.json({
          ok: {
            directories,
            assignments:
              request.input.id === (invitation ? pending.id : ana.id) ? state.assignments : [],
            revision: state.revision,
          } satisfies Answer<"staff.assignments">,
        });
      case "entries.titles":
        return Response.json({
          ok: request.input.entries.flatMap(({ collection, id }) => {
            const title = titles.get(id);
            return title ? [{ collection, id, title }] : [];
          }),
        });
      case "staff.replace":
        if (!("code" in request) || request.code !== "123456")
          return Response.json({
            refused: { code: "second_step", message: "Enter your code.", fields: ["code"] },
          });
        if (state.cancelled)
          return Response.json({
            refused: { code: "not_found", message: "This link has expired.", fields: [] },
          });
        if (request.input.revision !== state.revision)
          return Response.json({
            refused: { code: "condition", message: "Staff access changed.", fields: [] },
          });
        state.sent.push(request.input);
        return Response.json({
          ok: {
            url: link,
            emailed,
            expiresAt: pending.expiresAt,
          } satisfies Answer<"staff.replace">,
        });
      default:
        return Response.json({ ok: [] });
    }
  });
  return state;
}

async function actions(name: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Actions for ${name}` }, { timeout: 4000 }),
  );
  return within(await screen.findByRole("menu"));
}
async function review(invitation = false) {
  const menu = await actions(invitation ? ana.email : ana.name);
  expect(menu.queryByText("Invite again…")).toBeNull();
  fireEvent.click(menu.getByText(invitation ? "Review replacement…" : "Replace account…"));
  return within(await screen.findByRole("dialog"));
}
const confirm = () => fireEvent.click(screen.getByRole("checkbox", { name: /outside Pakshi/u }));
async function verify() {
  fireEvent.click(screen.getByRole("button", { name: /^(Replace account|Reissue invitation)$/u }));
  const code = await screen.findByRole("textbox", { name: "Code" });
  fireEvent.input(code, { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Go on" }));
}

it("confirms the reachable address and exact branch roles before a private replacement", async () => {
  const state = openTeam();
  await screen.findByRole("table", { name: "Team" }, { timeout: 4000 });
  expect(screen.queryByRole("button", { name: /Actions for Mira/u })).toBeNull();
  const dialog = await review();
  expect(dialog.getByText(/^Sydney \(Manager\).*Perth \(Reader\)/u)).toBeTruthy();
  expect(dialog.getByText(/invitations they sent/u)).toBeTruthy();
  confirm();
  fireEvent.input(dialog.getByLabelText("Their email address"), {
    target: { value: "new@example.test" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Replace account" }));
  expect(await dialog.findByText(/Confirm their identity/u)).toBeTruthy();
  expect(screen.queryByLabelText("Code")).toBeNull();
  confirm();
  await verify();
  const handoff = within(await screen.findByRole("dialog", { name: /new@example.test/u }));
  expect(handoff.getByText(link)).toBeTruthy();
  expect(handoff.getByText(/private message/u)).toBeTruthy();
  expect(state.sent).toEqual([
    {
      source: { kind: "member", id: "ana", email: ana.email, role: "desk" },
      assignments: [sydney, perth],
      revision: "one",
      email: "new@example.test",
      role: "desk",
    },
  ]);
});

it("stages all current and future branches for a reissue and emails only the reviewed access", async () => {
  const state = openTeam({ invitation: true, emailed: true });
  const dialog = await review(true);
  expect(dialog.getByText(/old invitation link/u)).toBeTruthy();
  fireEvent.click(dialog.getByRole("combobox", { name: "Role on the site" }));
  fireEvent.click(await screen.findByRole("option", { name: "Reader" }));
  fireEvent.click(dialog.getByRole("button", { name: /^Change…/u }));
  fireEvent.click(await screen.findByRole("radio", { name: /^Everything in Branches/u }));
  fireEvent.click(screen.getByRole("combobox", { name: "Role for all of them" }));
  fireEvent.click(await screen.findByRole("option", { name: "Reader" }));
  fireEvent.click(screen.getByRole("button", { name: "Use these assignments" }));
  await screen.findByText("Everything in Branches, also what is added later (Reader)");
  expect(screen.getByText(/Sydney \(Manager\).*Perth \(Reader\)/u)).toBeTruthy();
  confirm();
  await verify();
  await screen.findByText("The invitation is on its way to ana@example.test");
  expect(screen.queryByText(link)).toBeNull();
  expect(state.sent).toEqual([
    {
      source: { kind: "invitation", id: "pending" },
      email: ana.email,
      role: "reader",
      revision: "one",
      assignments: [all],
    },
  ]);
});

it("requires an explicit decision for a lost target and a retired directory", async () => {
  const state = openTeam({
    invitation: true,
    assignments: [
      { ...perth, target: "gone" },
      { ...all, directory: "regions" },
    ],
  });
  const dialog = await review(true);
  expect(dialog.getByText(/Change or remove unavailable/u)).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "Reissue invitation" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Remove assignments in Regions" }));
  expect(dialog.queryByRole("button", { name: "Reissue invitation" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: /^Change…/u }));
  fireEvent.click(await screen.findByRole("radio", { name: "Nothing in Branches" }));
  fireEvent.click(screen.getByRole("button", { name: "Use these assignments" }));
  const proposed = within(await screen.findByRole("group", { name: "New invitation" }));
  expect(proposed.getAllByText("No assignments")).toHaveLength(2);
  confirm();
  await verify();
  await screen.findByText(link);
  expect(state.sent[0]?.assignments).toEqual([]);
});

it("keeps other directories intact when the owner repairs a missing role", async () => {
  const regions = { ...all, directory: "regions" };
  const state = openTeam({
    invitation: true,
    assignments: [{ ...sydney, role: "retired" }, regions],
    directories: [
      { directory: "branches", collections: ["requests"] },
      { directory: "regions", collections: ["appointments"] },
    ],
  });
  const dialog = await review(true);
  expect(dialog.queryByRole("button", { name: "Reissue invitation" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Change…: Assignments in Branches" }));
  fireEvent.click(await screen.findByRole("combobox", { name: "Role for Sydney" }));
  fireEvent.click(await screen.findByRole("option", { name: "Manager" }));
  fireEvent.click(screen.getByRole("button", { name: "Use these assignments" }));
  await screen.findByText("Sydney (Manager)");
  confirm();
  await verify();
  await screen.findByText(link);
  expect(state.sent[0]?.assignments).toEqual(expect.arrayContaining([regions, sydney]));
  expect(state.sent[0]?.assignments).toHaveLength(2);
});

it("starts a new review after a stale decision and requires confirmation again", async () => {
  const state = openTeam();
  await review();
  confirm();
  state.revision = "two";
  state.assignments = [all];
  await verify();
  await screen.findByText(/Staff access changed/u);
  const fresh = await review();
  expect(fresh.getByText("Everything in Branches, also what is added later (Reader)")).toBeTruthy();
  expect(fresh.getByRole("checkbox", { checked: false })).toBeTruthy();
  confirm();
  await verify();
  await screen.findByText(link);
  expect(state.sent).toMatchObject([{ revision: "two", assignments: [all] }]);
});

it("removes a cancelled replacement from Team after a refused reissue", async () => {
  const state = openTeam({ invitation: true });
  await review(true);
  confirm();
  state.cancelled = true;
  await verify();
  await screen.findByText(/This link has expired/u);
  expect(screen.queryByText(ana.email)).toBeNull();
  const menu = await actions("lee@example.test");
  expect(menu.getByText("Invite again…")).toBeTruthy();
  expect(menu.queryByText("Review replacement…")).toBeNull();
});

it("offers no replacement in role preview", async () => {
  openTeam({ me: { ...owner, isLooking: true } });
  const menu = await actions(ana.name);
  expect(menu.queryByText("Replace account…")).toBeNull();
});
