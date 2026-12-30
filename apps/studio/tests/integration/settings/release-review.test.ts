import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

type Review = Answer<"staff.scope_review">;
type Access = Review["people"][number]["collections"][number]["before"][number];

const owner = {
  ...member,
  id: "jules",
  name: "Jules",
  role: { id: "owner", label: "Owner" },
  permissions: ["staff.edit"],
};
const none = { read: false, edit: false, publish: false, actions: [] };
const sydney = { kind: "assignment", directory: "branches", target: "syd" } as const;
const perth = { ...sydney, target: "per" };
const reads = { ...none, role: "reader", read: true };

const review = (people: Review["people"], more: Partial<Review> = {}): Review => ({
  release: 42,
  preparedAt: Date.parse("2026-12-30T10:00:00Z"),
  live: 41,
  runtime: "test",
  revision: "first",
  reviewRequired: true,
  approved: false,
  changes: [],
  targets: [
    { collection: "branches", id: "syd", title: "Sydney" },
    { collection: "branches", id: "per", title: "Perth" },
  ],
  people,
  ...more,
});
const ana = (before: readonly Access[], after: readonly Access[]) => ({
  id: "ana",
  name: "Ana",
  collections: [{ collection: "requests", before, after }],
});

function open(answer: () => Review, approve?: (revision: string) => Response, me = owner) {
  const asked: string[] = [];
  renderStudio<
    "staff.me" | "studio.open" | "staff.roles" | "staff.scope_review" | "staff.approve_scope"
  >("settings/team/releases/42", (request) => {
    asked.push(request.call);
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: me });
      case "studio.open":
        return Response.json({ ok: site });
      case "staff.scope_review":
        return Response.json({ ok: answer() });
      case "staff.approve_scope":
        return approve?.(request.input.revision) ?? Response.json({ ok: null });
      case "staff.roles":
        return Response.json({
          ok: { studio: {}, roles: [], permissions: [] } satisfies Answer<"staff.roles">,
        });
      default:
        return Response.json({ ok: [] });
    }
  });
  return asked;
}

/** The lines of a table, each cell after the other. */
async function linesOf(name: string) {
  const table = await screen.findByRole("table", { name }, { timeout: 4000 });
  return within(table)
    .getAllByRole("row")
    .map((row) => [...row.children].map((cell) => cell.textContent).join(" | "));
}

it("compares each branch by itself, with what the role never allows", async () => {
  const manager = { ...none, role: "manager", read: true };
  open(() =>
    review([
      ana(
        [
          { ...perth, ...reads },
          { ...sydney, ...manager, actions: ["approve"] },
        ],
        [
          { ...perth, ...reads },
          { ...sydney, ...manager, edit: true },
        ],
      ),
    ]),
  );
  expect(await linesOf("Requests, Ana")).toEqual([
    "What | Now | Release 42",
    "Perth in Branches",
    "Role | Reader | Reader",
    "See | Yes | Yes",
    "Not allowed either way: Edit and Approve",
    "Sydney in Branches",
    "Role | Manager | Manager",
    "See | Yes | Yes",
    "Edit | No | New",
    "Approve | Yes | Lost",
  ]);
  expect(screen.getByText("Loses rights")).toBeTruthy();
  expect(screen.queryByText("Loses access")).toBeNull();
});

it("shows what stays open at assigned branches when a site role stops opening the rest", async () => {
  open(() =>
    review([
      ana(
        [{ kind: "site", ...reads }],
        [
          { ...sydney, ...reads },
          { ...perth, ...reads },
        ],
      ),
      {
        ...ana([{ kind: "site", ...reads }], [{ ...sydney, ...reads, target: null }]),
        id: "ben",
        name: "Ben",
      },
    ]),
  );
  expect(await linesOf("Requests, Ana")).toEqual([
    "What | Now | Release 42",
    "Sydney and Perth in Branches",
    "Role | Readeron the whole site | Reader",
    "See | Yes | Yes",
    "Not allowed either way: Edit",
    "All other records",
    "Role | Readeron the whole site | None",
    "See | Yes | Lost",
    "Not allowed either way: Edit",
  ]);
  expect(await linesOf("Requests, Ben")).toContain("All of Branches, also later ones");
  expect(screen.getByText(/Some records will no longer open for Ana\./u)).toBeTruthy();
});

it("counts the records that move and those that keep the release offline", async () => {
  const binding = { collection: "requests", key: "branch", directory: "branches" };
  open(() =>
    review([], {
      changes: [
        {
          change: { kind: "changed", before: binding, after: { ...binding, key: "office" } },
          total: 1200,
          missing: 2,
          moved: 3,
        },
      ],
    }),
  );
  const changes = await screen.findByRole(
    "group",
    { name: "What decides who sees a record" },
    { timeout: 4000 },
  );
  const facts = within(changes)
    .getAllByRole("definition")
    .map((value) => value.textContent);
  expect(facts).toEqual(["1,200", "3", "2"]);
  expect(screen.getByText("Requests: 2 records without a place")).toBeTruthy();
});

it("approves only what the owner has read, and shows the access again if it has changed", async () => {
  let current = review([ana([{ ...sydney, ...reads }], [])]);
  open(
    () => current,
    (revision) => {
      if (revision !== current.revision)
        return Response.json({ refused: { code: "condition", message: "This is out of date." } });
      current = { ...current, approved: true };
      return Response.json({ ok: null });
    },
  );
  const approve = async () => {
    const button = await screen.findByRole(
      "button",
      { name: "Approve this access" },
      { timeout: 4000 },
    );
    fireEvent.click(button);
    const question = await screen.findByRole("alertdialog");
    fireEvent.click(within(question).getByRole("button", { name: "Approve this access" }));
  };
  await linesOf("Requests, Ana");
  current = review([ana([{ ...perth, ...reads }], [])], { revision: "second" });
  await approve();
  await screen.findByText(/This is out of date\./u);
  expect(await linesOf("Requests, Ana")).toContain("Perth in Branches");
  expect(screen.getByText("Needs approval")).toBeTruthy();
  await approve();
  await screen.findByText("The release isn't online yet");
  expect(screen.queryByRole("button", { name: "Approve this access" })).toBeNull();
});

it("doesn't ask for the review while an owner looks with a role", async () => {
  const asked = open(() => review([]), undefined, { ...owner, isLooking: true });
  await screen.findByText("You can only review this with your own role", {}, { timeout: 4000 });
  expect(asked).not.toContain("staff.scope_review");
});
