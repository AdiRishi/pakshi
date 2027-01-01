import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import type { Collection } from "../../../src/shell/site.ts";
import { member, renderStudio, site, type StaffRequest } from "../studio.tsx";

const requests: Collection = {
  name: "requests",
  label: "Workshop requests",
  made: "form",
  fields: {
    company: { kind: "text", label: "Company" },
    email: { kind: "text", label: "Contact email", private: true, format: "email" },
    teamSize: { kind: "number", label: "Team size", optional: true },
    latitude: { kind: "number", label: "Latitude", decimals: 6, optional: true },
    date: { kind: "date", label: "Requested date" },
    agreedDate: { kind: "date", label: "Agreed date", visitor: "hidden", staff: "read" },
    confirmed: { kind: "boolean", label: "Confirmed", visitor: "hidden", staff: "read" },
  },
  path: null,
  owned: false,
  showIf: {},
  title: "company",
  columns: ["company", "email", "teamSize", "date", "agreedDate", "confirmed"],
  filters: ["teamSize", "latitude", "date", "agreedDate", "confirmed"],
  todo: { confirmed: false },
  views: [],
  moderated: false,
  can: { create: false, change: false, delete: false, changeQuestions: false, publish: false },
  actions: [],
};

type Operation = "staff.me" | "studio.open" | "attention.waiting" | "staff.views" | "records.list";

async function openDesk(views: Collection["views"]) {
  const asked: StaffRequest<"records.list">["input"][] = [];
  renderStudio<Operation>("records/requests", (request) => {
    switch (request.call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["requests.read"] } });
      case "studio.open":
        return Response.json({
          ok: { ...site, shop: null, collections: [{ ...requests, views }] },
        });
      case "attention.waiting":
        return Response.json({ ok: [] });
      case "staff.views": {
        const saved = {
          id: "desk",
          name: "My desk",
          asked: { collection: "requests", show: "all", search: null, where: {}, orderBy: [] },
          view: { list: "all", columns: ["confirmed", "formerField", "teamSize"] },
          isCounted: false,
          problem: null,
        };
        const views: Answer<"staff.views"> = [
          saved,
          { ...saved, id: "search", name: "Willow", view: { list: "all", q: "Willow" } },
        ];
        return Response.json({ ok: views });
      }
      case "records.list": {
        asked.push(request.input);
        const list: Answer<"records.list"> = {
          items: [
            {
              id: "tea",
              title: "Willow Labs",
              version: "v1",
              createdAt: 1,
              updatedAt: 1,
              account: null,
              paymentId: null,
              deletedAt: null,
              isWaiting: true,
              actions: [],
              moderation: null,
              values: {
                company: "Willow Labs",
                teamSize: 8,
                date: "2027-01-05",
                agreedDate: "2027-01-07",
                confirmed: false,
              },
            },
          ],
          total: 1,
          nextCursor: null,
          seen: "read",
          titles: [],
        };
        return Response.json({ ok: list });
      }
    }
  });
  await screen.findByRole("link", { name: "Willow Labs" });
  return asked;
}

const headers = () => screen.getAllByRole("columnheader").map((cell) => cell.textContent);

it("keeps confirmation visible when Team size is added to the workshop form", async () => {
  await openDesk([]);
  expect(headers().slice(0, 2)).toEqual(["Company", "Confirmed"]);
});

it("shows both dates and confirmation by default and restores the surviving saved columns in order", async () => {
  await openDesk([{ table: ["company", "date", "agreedDate", "confirmed"] }]);
  const desk = ["Company", "Requested date", "Agreed date", "Confirmed", "Sent"];
  expect(headers()).toEqual(desk);
  fireEvent.click(screen.getByRole("radio", { name: "My desk" }));
  await waitFor(() => expect(headers()).toEqual(["Company", "Confirmed", "Team size"]));
  fireEvent.click(screen.getByRole("radio", { name: "Willow" }));
  await waitFor(() => expect(headers()).toEqual(desk));
});

function enter(label: string, value: string) {
  const input = screen.getByLabelText(label);
  act(() => input.focus());
  fireEvent.input(input, { target: { value } });
  act(() => input.blur());
}

it("finds workshops between two exact latitudes and shows the same bounds on the filter", async () => {
  const asked = await openDesk([]);
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  enter("Latitude from", "-20.164722");
  await screen.findByRole("button", { name: "Remove the filter Latitude: from -20.164722" });
  enter("Latitude up to", "-20.101234");
  await screen.findByRole("button", {
    name: "Remove the filter Latitude: -20.164722 – -20.101234",
  });
  await waitFor(() =>
    expect(asked.at(-1)?.where).toEqual({ latitude: { gte: -20.164722, lte: -20.101234 } }),
  );
});

it("keeps whole numbers in a team size filter", async () => {
  const asked = await openDesk([]);
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  enter("Team size from", "1250");
  await screen.findByRole("button", { name: "Remove the filter Team size: from 1,250" });
  await waitFor(() => expect(asked.at(-1)?.where).toEqual({ teamSize: { gte: 1250 } }));
});
