import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import type { Collection } from "../../../src/shell/site.ts";
import { member, renderStudio, site, type StaffRequest } from "../studio.tsx";

const requests: Collection = {
  name: "requests",
  label: "Requests",
  made: "records",
  fields: {
    subject: { kind: "text", label: "Subject" },
    branchId: { kind: "reference", to: "branches", label: "Branch" },
  },
  staffScope: "branchId",
  path: null,
  owned: false,
  showIf: {},
  title: "subject",
  columns: ["subject", "branchId"],
  filters: ["subject", "branchId", "createdAt", "updatedAt"],
  todo: null,
  views: [],
  moderated: false,
  can: { create: true, change: false, delete: false, changeQuestions: false, publish: false },
  canOnSome: { change: true, delete: true },
  actions: [
    { name: "approve", label: "Approve", confirm: "Tell the branch.", needsCode: false, input: {} },
  ],
};

type SavedRecord = Answer<"records.open">["record"];
const request = (id: string, subject: string, branchId: string, mayEdit: boolean): SavedRecord => ({
  id,
  title: subject,
  values: { subject, branchId },
  version: `${id}-1`,
  createdAt: 1,
  updatedAt: 1,
  account: null,
  paymentId: null,
  deletedAt: null,
  isWaiting: false,
  actions: mayEdit ? ["approve"] : [],
  can: { change: mayEdit, delete: mayEdit },
  moderation: null,
});

const titles = [
  { collection: "branches", id: "syd", title: "Sydney" },
  { collection: "branches", id: "per", title: "Perth" },
];

type Operation =
  | "staff.me"
  | "studio.open"
  | "attention.waiting"
  | "staff.views"
  | "records.list"
  | "records.open"
  | "records.choices"
  | "records.create"
  | "records.change"
  | "records.delete"
  | "records.run_action";

const gone = { refused: { code: "not_found", message: "This isn't there any more." } };

/** Ana edits and approves requests in Sydney, and only reads them in Perth. */
function openRequests(path: string, destinations = titles.slice(0, 1)) {
  let records = [
    request("easel", "New easel", "syd", true),
    request("kiln", "Kiln repair", "per", false),
  ];
  const sent: StaffRequest<Operation>[] = [];
  const answer = (message: StaffRequest<Operation>) => {
    switch (message.call) {
      case "staff.me":
        return { ok: { ...member, accessRevision: String(records.length) } };
      case "studio.open":
        return { ok: { ...site, shop: null, collections: [requests] } };
      case "attention.waiting":
      case "staff.views":
        return { ok: [] };
      case "records.list": {
        const listed: Answer<"records.list"> = {
          items: records,
          total: records.length,
          nextCursor: null,
          seen: "read",
          titles,
        };
        return { ok: listed };
      }
      case "records.open": {
        const record = records.find(({ id }) => id === message.input.id);
        return record ? { ok: { record, approved: null, titles } } : gone;
      }
      case "records.choices":
        return { ok: destinations.map(({ id, title }) => ({ id, title })) };
      case "records.create": {
        sent.push(message);
        const { id, values } = message.input;
        const saved = { ...request(id, "New chairs", "syd", true), values };
        records = [...records, saved];
        return { ok: saved };
      }
      case "records.change":
      case "records.delete":
      case "records.run_action":
        sent.push(message);
        return records.some(({ id }) => id === message.input.id)
          ? { refused: { code: "condition", message: "Somebody else has changed this." } }
          : gone;
    }
  };
  renderStudio<Operation>(path, (message) => Response.json(answer(message)));
  return {
    sent,
    transfer: (id: string) => {
      records = records.filter((one) => one.id !== id);
    },
  };
}

const wait = { timeout: 4000 };

it("edits a request where the role allows it and only shows one from another branch", async () => {
  openRequests("records/requests/easel");
  await screen.findByDisplayValue("New easel", {}, wait);
  expect(screen.getByText("Branch: Sydney")).toBeDefined();
  expect(screen.queryByRole("combobox", { name: /Branch/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
});

it("offers no change on a request from a branch where staff only read", async () => {
  openRequests("records/requests/kiln");
  await screen.findByText("Branch: Perth", {}, wait);
  expect(screen.queryByRole("textbox", { name: /Subject/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

it("adds a request to the only branch without asking for it", async () => {
  const { sent } = openRequests("records/requests/new");
  const subject = await screen.findByRole("textbox", { name: /Subject/ }, wait);
  expect(screen.getByRole("combobox", { name: /Branch/ })).toHaveProperty("value", "Sydney");
  fireEvent.input(subject, { target: { value: "New chairs" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(sent).toMatchObject([{ input: { values: { subject: "New chairs", branchId: "syd" } } }]),
  );
});

it("asks for the branch of a new request when there are several", async () => {
  const { sent } = openRequests("records/requests/new", titles);
  const subject = await screen.findByRole("textbox", { name: /Subject/ }, wait);
  fireEvent.input(subject, { target: { value: "New chairs" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const branch = screen.getByRole("combobox", { name: /Branch/ });
  await waitFor(() => expect(branch.getAttribute("aria-invalid")).toBe("true"));
  expect(branch).toHaveProperty("value", "");
  expect(sent).toEqual([]);
});

it("closes an approval of a request that moved away and offers the list again", async () => {
  const { sent, transfer } = openRequests("records/requests/easel");
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }, wait));
  const dialog = within(await screen.findByRole("alertdialog"));
  transfer("easel");
  fireEvent.click(dialog.getByRole("button", { name: "Approve" }));
  await screen.findByText("You can't open this any more");
  expect(sent).toMatchObject([{ input: { id: "easel", version: "easel-1" } }]);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.queryByText("New easel")).toBeNull();
  fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Requests" }));
  await screen.findByRole("link", { name: "Kiln repair" });
  expect(screen.queryByRole("link", { name: "New easel" })).toBeNull();
});

it("deletes only the version of a request that staff have read", async () => {
  const { sent } = openRequests("records/requests/easel");
  fireEvent.click(await screen.findByRole("button", { name: "More actions" }, wait));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(sent).toMatchObject([{ input: { id: "easel", version: "easel-1", forever: false } }]),
  );
});

it("leaves out a transferred request when returning to the list", async () => {
  const { transfer } = openRequests("records/requests?list=all");
  fireEvent.click(await screen.findByRole("link", { name: "New easel" }, wait));
  await screen.findByDisplayValue("New easel", {}, wait);
  transfer("easel");
  fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Requests" }));
  await screen.findByRole("link", { name: "Kiln repair" }, wait);
  expect(screen.queryByRole("link", { name: "New easel" })).toBeNull();
});

it("offers bulk changes only while every chosen request allows them", async () => {
  openRequests("records/requests?list=all");
  await screen.findByRole("link", { name: "Kiln repair" }, wait);
  const [, easel] = screen.getAllByRole("checkbox");
  if (!easel) throw new Error("The first request has no checkbox.");
  fireEvent.click(easel);
  await screen.findByRole("button", { name: "Delete" });
  expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Delete" })).toBeNull());
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Change/ })).toBeNull();
});
