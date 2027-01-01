import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../src/api.ts";
import type { Collection } from "../../src/shell/site.ts";
import { member, renderStudio, site } from "./studio.tsx";

const text = { kind: "text" } as const;
const events: Collection = {
  name: "events",
  label: "Events",
  made: "content",
  fields: {
    title: text,
    venue: text,
    host: text,
    city: text,
    phone: text,
    contact: text,
    state: { ...text, label: "Region" },
    seats: { kind: "number" },
  },
  path: null,
  owned: false,
  showIf: {},
  title: "title",
  columns: ["title", "venue", "host", "city", "phone", "contact"],
  filters: ["seats", "state"],
  todo: null,
  views: [{ table: ["seats", "title", "state", "venue"] }],
  moderated: false,
  can: { create: false, change: false, delete: false, changeQuestions: false, publish: false },
  actions: [],
};

type Operation = "staff.me" | "studio.open" | "attention.waiting" | "staff.views" | "content.list";

it("shows the ordered content fields beyond the usual two beside the publication state", async () => {
  renderStudio<Operation>("content/events", ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["events.read"] } });
      case "studio.open":
        return Response.json({ ok: { ...site, shop: null, collections: [events] } });
      case "attention.waiting":
      case "staff.views":
        return Response.json({ ok: [] });
      case "content.list": {
        const page: Answer<"content.list"> = {
          items: [
            {
              id: "tea",
              title: "Tea tasting",
              revision: "r1",
              draftRevision: "d1",
              published: [],
              changed: [],
              lacking: [],
              rewritten: [],
              scheduled: null,
              offline: null,
              publishedAt: null,
              review: null,
              lastStep: null,
              problem: null,
              updatedAt: 1,
              updatedBy: null,
              values: { title: "Tea tasting", venue: "Harbour", state: "Victoria", seats: 24 },
            },
          ],
          total: 1,
          nextCursor: null,
          seen: "read",
          titles: [],
        };
        return Response.json({ ok: page });
      }
    }
  });
  await screen.findByRole("link", { name: "Tea tasting" });
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Title",
    "State",
    "Seats",
    "Region",
    "Venue",
    "Last change",
  ]);
  expect(screen.getByRole("cell", { name: "Victoria" })).toBeDefined();
});
