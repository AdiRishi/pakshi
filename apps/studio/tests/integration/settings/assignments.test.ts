import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

type Assignments = Question<"staff.save_assignments">["assignments"];

const wait = { timeout: 4000 };
const owner = {
  ...member,
  id: "jules",
  name: "Jules",
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit", "people.edit", "branches.read"],
} satisfies Answer<"staff.me">;
const ana = { id: "ana", name: "Ana", role: { id: "desk", label: "Desk" } };
const branches = { syd: "Sydney", per: "Perth", mel: "Melbourne" };
const role = { help: null, lost: [], people: 0 };
const roles = {
  studio: {},
  roles: [
    { ...role, id: "manager", label: "Manager", can: ["requests.read", "requests.approve"] },
    { ...role, id: "reader", label: "Reader", can: ["requests.read", "appointments.read"] },
  ],
  permissions: [
    { name: "requests.read", label: "See Requests", comesWith: [] },
    { name: "requests.approve", label: "Approve requests", comesWith: [] },
    { name: "appointments.read", label: "See Appointments", comesWith: [] },
  ],
} satisfies Answer<"staff.roles">;

const requests: Answer<"studio.open">["collections"][number] = {
  name: "requests",
  label: "Requests",
  made: "records",
  fields: {},
  path: null,
  owned: false,
  showIf: {},
  title: null,
  columns: [],
  filters: [],
  todo: null,
  views: [],
  moderated: false,
  can: { create: false, change: false, delete: false, publish: false, changeQuestions: false },
  actions: [],
};

/**
 * A live site whose requests and appointments depend on branches. It refuses an outdated revision as
 * `staff.save_assignments` does, because the Runtime doesn't activate such a site yet.
 */
function openDesk(
  path: string,
  first: Record<string, Assignments>,
  { me = owner, isScoped = true }: { me?: Answer<"staff.me">; isScoped?: boolean } = {},
) {
  const saved = new Map(Object.entries(first));
  const asked: string[] = [];
  let revision = 1;
  const save = (id: string, assignments: Assignments) => {
    saved.set(id, assignments);
    revision += 1;
  };
  renderStudio<
    | "staff.me"
    | "studio.open"
    | "staff.list"
    | "staff.roles"
    | "staff.assignments"
    | "staff.save_assignments"
    | "entries.titles"
    | "entries.find"
  >(path, (request) => {
    asked.push(request.call);
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: me });
      case "studio.open":
        return Response.json({
          ok: { ...site, collections: saved.get(me.id)?.length ? [requests] : [] },
        });
      case "staff.list":
        return Response.json({
          ok: {
            members: [ana, owner].map(({ id, name, role }) => ({
              id,
              name,
              role,
              email: `${id}@example.test`,
              hasAuthenticator: true,
              getsEmails: true,
            })),
            invitations: [],
            isAppRequired: false,
          } satisfies Answer<"staff.list">,
        });
      case "staff.roles":
        return Response.json({ ok: roles });
      case "staff.assignments":
        return Response.json({
          ok: {
            revision: String(revision),
            directories: isScoped
              ? [{ directory: "branches", collections: ["requests", "appointments"] }]
              : [],
            assignments: (saved.get(request.input.id) ?? []).map((one) => ({
              directory: "branches",
              ...one,
            })),
          } satisfies Answer<"staff.assignments">,
        });
      case "staff.save_assignments":
        if (request.input.revision !== String(revision))
          return Response.json({
            refused: { code: "condition", message: "Staff access changed.", fields: [] },
          });
        save(request.input.id, request.input.assignments);
        return Response.json({ ok: null });
      case "entries.titles":
        return Response.json({
          ok: request.input.entries.flatMap(({ collection, id }) =>
            Object.entries(branches).flatMap(([known, title]) =>
              known === id ? [{ collection, id, title }] : [],
            ),
          ),
        });
      case "entries.find":
        return Response.json({
          ok: Object.entries(branches).map(([id, title]) => ({ id, title })),
        });
      default:
        return Response.json({ ok: [] });
    }
  });
  return { saved, asked, save };
}

async function change() {
  fireEvent.click(await screen.findByRole("button", { name: /^Change…: /u }, wait));
  return within(await screen.findByRole("dialog"));
}
type Panel = Awaited<ReturnType<typeof change>>;

async function choose(panel: Panel, list: string, option: string) {
  fireEvent.click(panel.getByRole("combobox", { name: list }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
const save = (panel: Panel) =>
  fireEvent.click(panel.getByRole("button", { name: "Save assignments" }));
const isClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

/** Each place with its role, as the page of the person lists them. */
const listed = async () =>
  within(await screen.findByRole("list", { name: "Assignments in Branches" }, wait))
    .getAllByRole("listitem")
    .map((line) => [...line.children].map((part) => part.textContent).join(": "));

it("gives another role at a second branch and leaves the first as it was", async () => {
  const { saved } = openDesk("settings/team/ana", { ana: [{ target: "syd", role: "manager" }] });
  const panel = await change();
  await choose(panel, "Chosen in Branches: Add…", "Perth");
  save(panel);
  expect(await panel.findByText("Choose a role.")).toBeTruthy();
  await choose(panel, "Role for Perth", "Reader");
  expect(panel.getByText("Doesn't open Appointments.")).toBeTruthy();
  expect(panel.getByText("Applies to Requests and Appointments as soon as you save.")).toBeTruthy();
  save(panel);
  await isClosed();
  expect(await listed()).toEqual(["Sydney: Manager", "Perth: Reader"]);
  expect(saved.get("ana")).toEqual([
    { target: "syd", role: "manager" },
    { target: "per", role: "reader" },
  ]);
});

it("never takes an empty list for nothing or for everything", async () => {
  const { saved } = openDesk("settings/team/ana", { ana: [{ target: "syd", role: "manager" }] });
  let panel = await change();
  fireEvent.click(panel.getByRole("button", { name: "Remove Sydney" }));
  save(panel);
  expect(await panel.findByText("Add at least one, or choose “Nothing”.")).toBeTruthy();
  fireEvent.click(panel.getByRole("radio", { name: /^Everything in Branches/u }));
  expect(panel.getByText("Everything in Branches, now and later")).toBeTruthy();
  await choose(panel, "Role for all of them", "Reader");
  save(panel);
  await isClosed();
  expect(saved.get("ana")).toEqual([{ target: null, role: "reader" }]);
  expect(await listed()).toEqual(["Everything in Branches, also what is added later: Reader"]);

  panel = await change();
  fireEvent.click(panel.getByRole("radio", { name: "Nothing in Branches" }));
  expect(
    panel.getByText("As soon as you save, Ana can't open Requests and Appointments."),
  ).toBeTruthy();
  save(panel);
  await isClosed();
  expect(saved.get("ana")).toEqual([]);
  expect(screen.getByText("No assignments")).toBeTruthy();
});

it("shows what a colleague saved meanwhile before the owner can replace it", async () => {
  const desk = openDesk("settings/team/ana", { ana: [{ target: "syd", role: "manager" }] });
  const panel = await change();
  desk.save("ana", [{ target: "per", role: "reader" }]);
  await choose(panel, "Role for Sydney", "Reader");
  save(panel);
  expect(await panel.findByText(/Ana has this now: Perth \(Reader\)\./u)).toBeTruthy();
  expect(desk.saved.get("ana")).toEqual([{ target: "per", role: "reader" }]);
  save(panel);
  await isClosed();
  expect(await listed()).toEqual(["Sydney: Reader"]);
});

it("opens the records in an owner's own menu once they assign themselves", async () => {
  openDesk("settings/team/jules", {});
  expect(await screen.findByText(/An owner needs an assignment too\./u, {}, wait)).toBeTruthy();
  const menu = screen.getByRole("navigation", { name: "Menu" });
  expect(within(menu).queryByText("Requests")).toBeNull();
  const panel = await change();
  expect(panel.getByText(/You're changing your own access\./u)).toBeTruthy();
  fireEvent.click(panel.getByRole("radio", { name: /^Everything in Branches/u }));
  await choose(panel, "Role for all of them", "Manager");
  save(panel);
  await isClosed();
  expect(await within(menu).findByText("Requests")).toBeTruthy();
});

it("asks nothing about assignments while an owner looks with a role", async () => {
  const { asked } = openDesk("settings/team/ana", {}, { me: { ...owner, isLooking: true } });
  await screen.findByText("You can only see assignments with your own role", {}, wait);
  expect(asked).not.toContain("staff.assignments");
});

it("keeps the team as it was on a site without assignments", async () => {
  const { asked } = openDesk("settings/team", {}, { isScoped: false });
  await screen.findByRole("table", { name: "Team" }, wait);
  await waitFor(() => expect(asked).toContain("staff.assignments"));
  expect(screen.queryByText("Assignments")).toBeNull();
});
