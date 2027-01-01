import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

const owner = {
  ...member,
  id: "jules",
  name: "Jules",
  email: "jules@example.test",
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit", "settings.edit"],
} satisfies Answer<"staff.me">;
const link = {
  url: "https://tea.example.test/studio/new-password#test-link",
  expiresAt: Date.UTC(2030, 0, 12, 10, 45),
} satisfies Answer<"staff.make_password_link">;

function mail(from: string | null) {
  return Response.json({
    ok: { from, state: "missing", lastSentAt: null, why: null } satisfies Answer<"email.standing">,
  });
}

async function openTeam(standing: Response | Promise<Response>, me: Answer<"staff.me"> = owner) {
  renderStudio("settings/team", (request) => {
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: me });
      case "studio.open":
        return Response.json({ ok: site });
      case "staff.connect_authenticator":
        return Response.json({
          ok: {
            address: "otpauth://totp/tea?secret=TEST",
            recoveryCodes: ["test-code"],
          } satisfies Answer<"staff.connect_authenticator">,
        });
      case "staff.confirm_authenticator":
        me = { ...me, hasAuthenticator: true, needsAuthenticator: false };
        return Response.json({ ok: null });
      case "staff.roles":
        return Response.json({ ok: { studio: {}, roles: [] } });
      case "staff.list":
        return Response.json({
          ok: {
            members: [me, member],
            invitations: [],
            isAppRequired: false,
          } satisfies Answer<"staff.list">,
        });
      case "staff.assignments":
        return Response.json({
          ok: {
            directories: [],
            assignments: [],
            revision: "1",
          } satisfies Answer<"staff.assignments">,
        });
      case "email.standing":
        return standing;
      case "staff.make_password_link":
        if (request.input.id !== member.id) return Response.error();
        if ("code" in request && request.code === "123456") return Response.json({ ok: link });
        return Response.json({
          refused: { code: "second_step", message: "Enter your code.", fields: ["code"] },
        });
      default:
        return Response.json({ ok: [] });
    }
  });
  const actions = await screen.findByRole(
    "button",
    { name: /Actions (for|pour) Mira/u },
    { timeout: 4000 },
  );
  expect(screen.queryByRole("button", { name: /Actions (for|pour) Jules/u })).toBeNull();
  fireEvent.click(actions);
  await screen.findByRole("menuitem", { name: /Change role|Changer le rôle/u });
}

it("hides password links when a site has a sender even if the provider is missing", async () => {
  await openTeam(mail("tea@example.test"));
  expect(screen.queryByRole("menuitem", { name: "Make a link for a new password" })).toBeNull();
});

it("waits for confirmation that the site has no sender", async () => {
  const standing = Promise.withResolvers<Response>();
  await openTeam(standing.promise);
  const action = { name: "Make a link for a new password" };
  expect(screen.queryByRole("menuitem", action)).toBeNull();
  standing.resolve(mail(null));
  expect(await screen.findByRole("menuitem", action)).toBeTruthy();
});

it("helps an owner set up an authenticator before making a password link", async () => {
  await openTeam(mail(null), { ...owner, hasAuthenticator: false, needsAuthenticator: true });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Make a link for a new password" }));
  const setup = await screen.findByRole("dialog", { name: "First, a code from your phone" });
  fireEvent.click(within(setup).getByRole("button", { name: "Set it up" }));
  const connect = within(
    await screen.findByRole("dialog", { name: "Connect an authenticator app" }),
  );
  fireEvent.input(connect.getByLabelText("Your password now"), {
    target: { value: "test password" },
  });
  fireEvent.click(connect.getByRole("button", { name: "Next" }));
  fireEvent.input(await screen.findByRole("textbox", { name: "Code" }), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  fireEvent.click(await screen.findByRole("button", { name: "I've kept them" }));
  fireEvent.click(screen.getByRole("button", { name: "Invite someone" }));
  await screen.findByRole("dialog", { name: "Invite someone" });
  expect(screen.queryByText(link.url)).toBeNull();
});

it.each(["en", "fr"] as const)(
  "shows a private password link once after the owner's code in %s",
  async (language) => {
    await openTeam(mail(null), { ...owner, language });
    const french = language === "fr";
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: french
          ? "Créer un lien pour un nouveau mot de passe"
          : "Make a link for a new password",
      }),
    );
    const code = await screen.findByRole("textbox", { name: "Code" });
    expect(screen.queryByText(link.url)).toBeNull();
    fireEvent.input(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: french ? "Continuer" : "Go on" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Mira/u }));
    expect(dialog.getByText(link.url)).toBeTruthy();
    expect(
      dialog.getByText(
        french
          ? /Mira.*message privé.*authentification.*code de secours/u
          : /Mira.*private message.*authenticator app.*recovery code/u,
      ),
    ).toBeTruthy();
    expect(dialog.getByText(french ? /une fois.*10:45/u : /once.*10:45/u)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: french ? "Fermer" : "Close" }));
    await waitFor(() => expect(screen.queryByText(link.url)).toBeNull());
  },
);
