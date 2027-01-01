import { linkToPage } from "@repo/definition/wire";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import type { Collection } from "../../../src/shell/site.ts";
import { member, renderStudio, site } from "../studio.tsx";

const enquiries: Collection = {
  name: "enquiries",
  label: "Course enquiries",
  made: "form",
  fields: {
    participant: { kind: "text", label: "Participant", private: true, format: "email" },
    company: { kind: "text", label: "Company" },
    contact: { kind: "text", label: "Company contact", format: "email" },
    needs: { kind: "text", label: "Accommodation needs", private: true, multiline: true },
    people: {
      kind: "group",
      label: "First person",
      fields: {
        role: { kind: "text", label: "Role" },
        diet: { kind: "text", label: "Diet", private: true },
        lessonId: { kind: "reference", label: "Lesson", to: "courses" },
      },
    },
    courseId: { kind: "reference", label: "Course", to: "courses" },
    wishes: {
      kind: "list",
      label: "Other courses",
      fields: { courseId: { kind: "reference", label: "Course", to: "courses" } },
    },
    website: { kind: "link", label: "Website" },
    page: { kind: "link", label: "Seen on" },
    accountId: { kind: "account", label: "Account" },
    status: { kind: "privateLink", label: "Status page", path: "/status/$token" },
  },
  path: null,
  owned: false,
  showIf: {},
  title: "company",
  columns: ["company"],
  filters: [],
  todo: null,
  views: [],
  moderated: false,
  can: { create: false, change: false, delete: false, changeQuestions: false, publish: false },
  actions: [],
};
const record: Answer<"records.open">["record"] = {
  id: "willow",
  title: "Willow Labs",
  version: "v1",
  createdAt: 1,
  updatedAt: 1,
  account: null,
  paymentId: null,
  deletedAt: null,
  isWaiting: false,
  actions: [],
  moderation: null,
  values: {
    participant: "ines@home.example",
    company: "Willow Labs",
    contact: "office@willow.example",
    needs: "A room without stairs",
    people: { role: "Designer", diet: "No gluten", lessonId: "glaze" },
    courseId: "glaze",
    wishes: [{ id: "first", courseId: "glaze" }],
    website: "https://willow.example/team",
    page: linkToPage({ collection: "courses", id: "glaze" }),
    accountId: "ines",
    status: {
      $link: { token: "secret-token", url: "https://tea.example.test/status/secret-token" },
    },
  },
};
/** What staff call them. Visitors don't know these names yet. */
const titles = [
  { collection: "courses", id: "glaze", title: "Unannounced glaze week" },
  { collection: "accounts", id: "ines", title: "Ines of Willow" },
];

it("starts a reply to the company with only what it may read, and shows staff everything", async () => {
  renderStudio<
    | "staff.me"
    | "studio.open"
    | "records.list"
    | "records.open"
    | "attention.waiting"
    | "notes.list"
  >("records/enquiries", ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["enquiries.read"] } });
      case "studio.open":
        return Response.json({ ok: { ...site, shop: null, collections: [enquiries] } });
      case "records.list":
        return Response.json({
          ok: {
            items: ["Ash Ltd", "Willow Labs", "Yew Ltd"].map((title) => ({
              ...record,
              id: title,
              title,
            })),
            total: 3,
            nextCursor: null,
            seen: "read",
            titles: [],
          } satisfies Answer<"records.list">,
        });
      case "records.open":
        return Response.json({ ok: { record, titles } });
      default:
        return Response.json({ ok: [] });
    }
  });
  fireEvent.click(await screen.findByRole("link", { name: "Willow Labs" }, { timeout: 4000 }));
  const reply = await screen.findByRole("link", { name: "Answer by email" });
  const draft = new URL(reply.getAttribute("href") ?? "");
  expect(decodeURIComponent(draft.pathname)).toBe("office@willow.example");
  const body = draft.searchParams.get("body") ?? "";
  expect(body.trim().split("\n")).toEqual([
    "> Company: Willow Labs",
    "> Company contact: office@willow.example",
    "> First person: Designer",
    "> Website: https://willow.example/team",
  ]);
  const panel = within(screen.getByRole("dialog"));
  panel.getByText("A room without stairs");
  expect(panel.getAllByText(/Unannounced glaze week/u).length).toBeGreaterThan(0);
});
