import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

it("asks a named successor to sign in and accept before returning to the organization owner", async () => {
  renderStudio("succession#link", ({ call }: { call: Call | Parameters<typeof api.signIn>[0] }) => {
    if (call === "sign_in.read_succession")
      return Response.json({ ok: { email: member.email, existing: true } });
    if (call === "sign_in.start") return Response.json({ ok: { needsCode: true } });
    if (call === "sign_in.finish" || call === "sign_in.accept_succession")
      return Response.json({ ok: null });
    return reply({ call });
  });
  const password = await screen.findByLabelText(/Password/u);
  expect(screen.getByDisplayValue(member.email)).toBeTruthy();
  fireEvent.input(password, { target: { value: "several words in a row" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.input(await screen.findByLabelText(/^Code/u), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /agree to become/u }));
  fireEvent.click(screen.getByRole("button", { name: "Accept ownership" }));
  expect(await screen.findByText(/Ask the organization owner to finish/u)).toBeTruthy();
});

/** An invitation for somebody who already has a staff account. An old sign-in counts again after the next one. */
function openSuccession({ mustConnect = false, signedInLongAgo = false }) {
  const now = { mustConnect, signedInLongAgo };
  renderStudio("succession#link", ({ call }: { call: Call | Parameters<typeof api.signIn>[0] }) => {
    switch (call) {
      case "sign_in.read_succession":
        return Response.json({ ok: { email: member.email, existing: true } });
      case "sign_in.start":
        return Response.json({ ok: { needsCode: false } });
      case "staff.me":
        return Response.json({
          ok: { ...member, hasAuthenticator: !now.mustConnect, mustConnect: now.mustConnect },
        });
      case "staff.connect_authenticator":
        return Response.json({
          ok: { address: "otpauth://totp/Tea?secret=TEST", recoveryCodes: ["one-time-code"] },
        });
      case "staff.confirm_authenticator":
        now.mustConnect = false;
        return Response.json({ ok: null });
      case "sign_in.accept_succession": {
        const isRefused = now.mustConnect || now.signedInLongAgo;
        now.signedInLongAgo = false;
        return isRefused
          ? Response.json({ refused: { code: "signed_out", message: "Sign in and try again." } })
          : Response.json({ ok: null });
      }
      default:
        return reply({ call });
    }
  });
}

async function signIn() {
  fireEvent.input(await screen.findByLabelText(/^Password/u), {
    target: { value: "several words in a row" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

const consent = { name: /agree to become/u };

it("returns a successor to required app setup after they cancel it, and then lets them accept", async () => {
  openSuccession({ mustConnect: true });
  await signIn();
  const setup = await screen.findByRole("dialog", { name: "Connect an authenticator app" });
  fireEvent.click(within(setup).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("checkbox", consent)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Set it up" }));
  fireEvent.input(await screen.findByLabelText(/Your password/u), {
    target: { value: "several words in a row" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.input(await screen.findByLabelText(/^Code/u), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  fireEvent.click(await screen.findByRole("button", { name: "I've kept them" }));
  fireEvent.click(await screen.findByRole("checkbox", consent));
  fireEvent.click(screen.getByRole("button", { name: "Accept ownership" }));
  expect(await screen.findByText(/Ask the organization owner to finish/u)).toBeTruthy();
});

it("lets a successor sign in again when their sign-in is too old to accept ownership", async () => {
  openSuccession({ signedInLongAgo: true });
  await signIn();
  fireEvent.click(await screen.findByRole("checkbox", consent));
  fireEvent.click(screen.getByRole("button", { name: "Accept ownership" }));
  expect(await screen.findByText("Sign in and try again.")).toBeTruthy();
  await signIn();
  await screen.findByRole("checkbox", consent);
  fireEvent.click(screen.getByRole("button", { name: "Accept ownership" }));
  expect(await screen.findByText(/Ask the organization owner to finish/u)).toBeTruthy();
});

it("shows the successor their recovery codes after confirming enrollment, without opening Studio", async () => {
  renderStudio("succession#link", ({ call }: { call: Call | Parameters<typeof api.signIn>[0] }) => {
    if (call === "sign_in.read_succession")
      return Response.json({ ok: { email: member.email, existing: false } });
    if (call === "sign_in.prepare_successor")
      return Response.json({
        ok: {
          enrollment: "browser",
          address: "otpauth://totp/Tea?secret=TEST",
          recoveryCodes: ["one-time-code"],
        },
      });
    if (call === "sign_in.confirm_successor") return Response.json({ ok: null });
    return reply({ call });
  });
  fireEvent.input(await screen.findByLabelText(/Your name/u), { target: { value: member.name } });
  fireEvent.input(screen.getByLabelText(/Choose a password/u), {
    target: { value: "several words in a row" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set up an authenticator to accept" }));
  fireEvent.input(await screen.findByLabelText(/^Code/u), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByText("one-time-code")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "I've kept them" }));
  expect(await screen.findByText(/Ask the organization owner to finish/u)).toBeTruthy();
});
