import { fireEvent, screen, within, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { setLanguage } from "../../../src/i18n/index.ts";
import { member, renderStudio, site } from "../studio.tsx";

const owner = {
  ...member,
  id: "jules",
  name: "Jules",
  email: "jules@example.test",
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit", "settings.edit"],
  getsEmails: true,
} satisfies Answer<"staff.me">;

const invitation = {
  id: "lee",
  role: owner.role,
  email: "lee@example.test",
  expiresAt: Date.UTC(2030, 0, 12),
};

function openStudio({
  me = owner,
  codes = "exhausted",
  path = "",
  accepted = false,
  succession,
  sendsEmails = true,
}: {
  me?: Answer<"staff.me">;
  codes?: Answer<"staff.recovery_options">;
  path?: string;
  accepted?: boolean;
  succession?: Answer<"staff.list">["succession"];
  sendsEmails?: boolean;
} = {}) {
  const lee = { ...owner, id: "lee", email: invitation.email, name: "Lee" };
  let team: Answer<"staff.list"> = {
    members: accepted ? [owner, member, lee] : [owner, member],
    invitations: accepted ? [] : [invitation],
    isAppRequired: false,
    ...(succession && { succession }),
  };
  renderStudio(path, (request) => {
    const { call } = request;
    if (
      (call === "staff.invite" || call === "staff.remove") &&
      (!("code" in request) || request.code !== "123456")
    )
      return Response.json({
        refused: { code: "second_step", message: "Enter your code.", fields: ["code"] },
      });
    switch (call) {
      case "staff.me":
        return Response.json({ ok: me });
      case "studio.open":
        return Response.json({ ok: site });
      case "staff.object_to_succession":
        if (!team.succession || request.input.id !== team.succession.id) return Response.error();
        team = { ...team, succession: { ...team.succession, frozen: true } };
        return Response.json({ ok: null });
      case "staff.list":
        return Response.json({ ok: team });
      case "staff.invite":
        if (request.input.role !== "owner" || request.input.email !== "jo@example.test")
          return Response.error();
        return Response.json({
          ok: {
            url: "https://tea.example.test/studio/invitation#jo",
            expiresAt: Date.UTC(2030, 0, 12),
            emailed: sendsEmails,
          } satisfies Answer<"staff.invite">,
        });
      case "staff.remove":
        team = { ...team, members: team.members.filter(({ id }) => id !== request.input.id) };
        return Response.json({ ok: null });
      case "staff.recovery_options":
        return Response.json({ ok: codes });
      case "staff.roles":
        return Response.json({
          ok: {
            studio: {},
            roles: [member.role, owner.role].map((role) => ({
              ...role,
              help: null,
              can: [],
              lost: [],
              people: 1,
            })),
            permissions: [],
          } satisfies Answer<"staff.roles">,
        });
      case "staff.assignments":
        return Response.json({ ok: { directories: [], assignments: [], revision: "1" } });
      case "email.standing":
        return Response.json({
          ok: {
            from: sendsEmails ? "tea@example.test" : null,
            state: sendsEmails ? "uncertain" : "missing",
            lastSentAt: null,
            why: null,
          } satisfies Answer<"email.standing">,
        });
      default:
        return Response.json({ ok: [] });
    }
  });
}

const invite = { name: "Invite another owner" };
const review = { name: "Review recovery options" };

async function enterCode() {
  const code = await screen.findByRole("textbox", { name: "Code" });
  fireEvent.input(code, { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Go on" }));
}

it("still offers the only owner a full owner invitation while another is pending", async () => {
  openStudio({ sendsEmails: false });
  fireEvent.click(await screen.findByRole("link", invite, { timeout: 4000 }));
  const dialog = within(await screen.findByRole("dialog", { name: "Invite someone" }));
  expect(await dialog.findByRole("radio", { name: "Owner", checked: true })).toBeTruthy();
  expect(dialog.getByText(/remove you/u)).toBeTruthy();
  fireEvent.input(dialog.getByLabelText("Their email address"), {
    target: { value: "jo@example.test" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Invite" }));
  await enterCode();
  const link = within(await screen.findByRole("dialog", { name: /jo@example.test/u }));
  expect(link.getByText(/private message/u)).toBeTruthy();
  expect(link.getByText("https://tea.example.test/studio/invitation#jo")).toBeTruthy();
});

it.each([member, { ...owner, isLooking: true }])(
  "keeps owner recovery off Home for $name outside their owner role",
  async (me) => {
    openStudio({ me });
    await screen.findByText("Nothing is waiting for you", {}, { timeout: 4000 });
    expect(screen.queryByRole("link", invite)).toBeNull();
    expect(screen.queryByRole("link", review)).toBeNull();
  },
);

it("distinguishes an outstanding invitation, uncertain email and spent recovery codes", async () => {
  openStudio();
  fireEvent.click(await screen.findByRole("link", review, { timeout: 4000 }));
  expect(await screen.findByText(/no recovery codes left/u)).toBeTruthy();
  expect(screen.getByText(/invitation is still pending/u)).toBeTruthy();
  expect(await screen.findByText("The last email wasn't confirmed")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: /Send a test/u }));
  expect(await screen.findByRole("button", { name: "Send me one" })).toBeTruthy();
});

it("asks a French owner to check that they saved their unused codes", async () => {
  openStudio({ me: { ...owner, language: "fr" }, codes: "available" });
  fireEvent.click(
    await screen.findByRole(
      "link",
      { name: "Vérifier les options de récupération" },
      { timeout: 4000 },
    ),
  );
  expect(await screen.findByText(/Vérifiez que vous les avez conservés/u)).toBeTruthy();
  expect(await screen.findByText("Le dernier e-mail n'a pas été confirmé")).toBeTruthy();
});

it("lets a Studio owner object and shows that the request is frozen", async () => {
  openStudio({
    path: "settings/team",
    succession: { id: "claim", email: "maya@birds.example", frozen: false },
  });
  const object = { name: "Object to this request" };
  fireEvent.click(await screen.findByRole("button", object));
  const question = within(await screen.findByRole("alertdialog"));
  fireEvent.click(question.getByRole("button", object));
  expect(await screen.findByText(/The request is frozen/u)).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("button", object)).toBeNull());
});

it("hides the reminder once another owner has joined", async () => {
  openStudio({ path: "settings/team?recovery=true", accepted: true });
  await screen.findByText("Another owner has joined the team.", {}, { timeout: 4000 });
  fireEvent.click(screen.getByRole("link", { name: "Home" }));
  await screen.findByText("Nothing is waiting for you");
  expect(screen.queryByRole("link", invite)).toBeNull();
  expect(screen.queryByRole("link", review)).toBeNull();
});

it("brings the reminder back after the second owner is removed", async () => {
  openStudio({ path: "settings/team?recovery=true", accepted: true });
  fireEvent.click(
    await screen.findByRole("button", { name: "Actions for Lee" }, { timeout: 4000 }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove…" }));
  const question = within(await screen.findByRole("alertdialog"));
  fireEvent.click(question.getByRole("button", { name: "Remove" }));
  await enterCode();
  await screen.findByText("There's no other owner on the team.");
  fireEvent.click(await screen.findByRole("link", { name: "Home" }));
  expect(await screen.findByRole("link", review)).toBeTruthy();
});

it("shows an owner without email or an app where to set up recovery codes", async () => {
  openStudio({
    me: { ...owner, hasAuthenticator: false, needsAuthenticator: true },
    codes: "no_app",
    sendsEmails: false,
  });
  fireEvent.click(await screen.findByRole("link", review, { timeout: 4000 }));
  await screen.findByText(/haven't connected an authenticator app/u);
  expect(await screen.findByText("This site can't send password reset links.")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Send a test/u })).toBeNull();
  const main = within(screen.getByRole("main"));
  fireEvent.click(main.getByRole("link", { name: "Your account" }));
  expect(await screen.findByRole("button", { name: "Set it up" })).toBeTruthy();
});

it("asks a new owner to connect an app before inviting another owner", async () => {
  openStudio({
    me: { ...owner, hasAuthenticator: false, needsAuthenticator: true },
    codes: "no_app",
  });
  fireEvent.click(await screen.findByRole("link", invite, { timeout: 4000 }));
  expect(await screen.findByRole("dialog", { name: "First, a code from your phone" })).toBeTruthy();
});

it("keeps the invitation when the owner chooses the owner role and backs out of setup", async () => {
  openStudio({
    me: { ...owner, hasAuthenticator: false, needsAuthenticator: true },
    codes: "no_app",
    path: "settings/team",
  });
  const invite = { name: "Invite someone" };
  fireEvent.click(await screen.findByRole("button", invite, { timeout: 4000 }));
  const dialog = within(await screen.findByRole("dialog", invite));
  fireEvent.input(dialog.getByLabelText("Their email address"), {
    target: { value: "jo@example.test" },
  });
  fireEvent.click(await dialog.findByRole("radio", { name: "Owner" }));
  fireEvent.click(dialog.getByRole("button", { name: "Invite" }));
  const setup = await screen.findByRole("dialog", { name: "First, a code from your phone" });
  fireEvent.click(within(setup).getByRole("button", { name: "Cancel" }));
  const back = within(await screen.findByRole("dialog", invite));
  expect(back.getByDisplayValue("jo@example.test")).toBeTruthy();
  expect(await back.findByRole("radio", { name: "Owner", checked: true })).toBeTruthy();
});

it("warns the first owner about password resets before setup without email", async () => {
  await setLanguage("en");
  const first = {
    ...owner,
    hasAuthenticator: false,
    permissions: [...owner.permissions, "orders.read"],
  } satisfies Answer<"staff.me">;
  renderStudio("invitation#setup", ({ call }: { call: string }) => {
    switch (call) {
      case "sign_in.read_site":
        return Response.json({ ok: { name: site.name } });
      case "sign_in.read_invitation":
        return Response.json({
          ok: { email: owner.email, role: owner.role, setup: { sendsEmails: false } },
        });
      case "sign_in.accept_invitation":
        return Response.json({ ok: null });
      case "staff.me":
        return Response.json({ ok: first });
      case "studio.open":
        return Response.json({
          ok: { ...site, opensOn: "orders" } satisfies Answer<"studio.open">,
        });
      case "staff.list":
        return Response.json({ ok: { members: [first], invitations: [], isAppRequired: false } });
      case "orders.list":
        return Response.json({ ok: { items: [], nextCursor: null, total: null, seen: null } });
      default:
        return Response.json({ ok: [] });
    }
  });
  await screen.findByText(/can't email you a password reset link/u, {}, { timeout: 4000 });
  fireEvent.input(screen.getByLabelText("Your name"), { target: { value: "Jules" } });
  fireEvent.input(screen.getByLabelText("Choose a password"), {
    target: { value: "tea and biscuits" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Get started" }));
  expect(await screen.findByRole("link", review)).toBeTruthy();
});
