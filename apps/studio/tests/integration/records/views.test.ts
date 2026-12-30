import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import type { Collection } from "../../../src/shell/site.ts";
import { member, renderStudio, site, type StaffRequest } from "../studio.tsx";

function reviews(publish: boolean): Collection {
  return {
    name: "reviews",
    label: "Reviews",
    made: "records",
    fields: { title: { kind: "text" } },
    path: null,
    owned: false,
    showIf: {},
    title: "title",
    columns: ["title"],
    filters: ["title", "createdAt", "updatedAt"],
    todo: null,
    views: [],
    moderated: true,
    can: { create: true, change: true, delete: true, changeQuestions: false, publish },
    actions: [],
  };
}

function review(
  id: string,
  title: string,
  approved: boolean,
): Answer<"records.list">["items"][number] {
  return {
    id,
    title,
    values: { title },
    version: "v1",
    createdAt: 1,
    updatedAt: 1,
    account: null,
    paymentId: null,
    deletedAt: null,
    isWaiting: false,
    actions: [],
    moderation: approved
      ? { state: "approved", isOnline: true, note: null, since: null, version: null }
      : { state: "waiting", isOnline: false, note: null, since: 1, version: "review1" },
  };
}

type Operation =
  | "staff.me"
  | "studio.open"
  | "attention.waiting"
  | "staff.views"
  | "records.list"
  | "records.approve";

async function openQueue(publish: boolean) {
  const permissions = ["reviews.read", "reviews.edit"];
  if (publish) permissions.push("reviews.publish");
  const rows = [
    review("class", "Art class", false),
    review("fair", "Art fair", true),
    review("concert", "Music day", false),
  ];
  const approval = Promise.withResolvers<StaffRequest<"records.approve">>();
  const answer = (request: StaffRequest<Operation>) => {
    switch (request.call) {
      case "staff.me":
        return { ...member, permissions };
      case "studio.open":
        return { ...site, shop: null, collections: [reviews(publish)] };
      case "attention.waiting":
        return [];
      case "staff.views":
        return [
          {
            id: "c6f9b045-4d02-4b40-854b-7b24a28b1b75",
            name: "Art to review",
            isCounted: true,
            problem: null,
            asked: {
              collection: "reviews",
              show: "for_review",
              where: {},
              search: "Art",
              orderBy: [],
            },
            view: { list: "for_review", q: "Art" },
          },
        ] satisfies Answer<"staff.views">;
      case "records.approve":
        approval.resolve(request);
        return { done: 1, left: 0, added: 0, refused: [] };
      case "records.list": {
        const { input } = request;
        const matches = rows.filter(
          (row) =>
            input.show !== "deleted" &&
            row.title.includes(input.search ?? "") &&
            (input.show === "all" || row.moderation?.state === "waiting"),
        );
        return {
          items: matches.slice(0, input.limit),
          total: matches.length,
          nextCursor: null,
          seen: "read",
          titles: [],
        } satisfies Answer<"records.list">;
      }
    }
  };
  renderStudio<Operation>("records/reviews?list=deleted", (message) =>
    Response.json({ ok: answer(message) }),
  );
  const saved = await screen.findByRole("radio", { name: "Art to review" });
  fireEvent.click(saved);
  await screen.findByRole("link", { name: "Art class" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
  return { approval: approval.promise };
}

it("submits only pending matches in a saved review queue for approval", async () => {
  const { approval } = await openQueue(true);
  expect(screen.queryByRole("link", { name: "Art fair" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Music day" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  fireEvent.click(await screen.findByRole("button", { name: "Approve 1" }));
  expect(await approval).toMatchObject({
    input: { collection: "reviews" },
    many: {
      selection: {
        list: { collection: "reviews", show: "for_review", search: "Art" },
        ids: ["class"],
        seen: "read",
      },
    },
  });
});

it("keeps approval out of the same queue for staff who can only edit", async () => {
  await openQueue(false);
  expect(screen.getByRole("button", { name: /Change/ })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});
