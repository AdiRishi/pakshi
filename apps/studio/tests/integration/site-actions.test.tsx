import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer, Question } from "../../src/api.ts";
import type { Collection } from "../../src/shell/site.ts";
import { opened, stateAt } from "../unit/content/entry.ts";
import { member, renderStudio, site } from "./studio.tsx";

const confirm = {
  name: "confirm",
  label: "Confirm group",
  input: { guide: { kind: "text", label: "Guide" } },
  confirm: "Send the booking to the guide.",
  needsCode: false,
} satisfies Collection["actions"][number];

const bookings: Collection = {
  name: "bookings",
  label: "Bookings",
  made: "records",
  fields: { title: { kind: "text", label: "Booking" } },
  title: "title",
  actions: [confirm],
  can: { change: true, create: true, changeQuestions: false, delete: true, publish: true },
  owned: false,
  moderated: false,
  path: null,
  todo: null,
  views: [],
  columns: ["title"],
  filters: ["title"],
  showIf: {},
};

function openBooking() {
  let changed = false;
  const sent: Question<"records.run_action">[] = [];
  renderStudio("records/bookings/class", ({ call, input }) => {
    if (call === "staff.me") return Response.json({ ok: member });
    if (call === "studio.open")
      return Response.json({ ok: { ...site, shop: null, collections: [bookings] } });
    if (call === "records.open") {
      const title = changed ? "Group of 20" : "Group of 12";
      const ok: Answer<"records.open"> = {
        record: {
          id: "class",
          version: changed ? "two" : "one",
          title,
          values: { title },
          actions: ["confirm"],
          account: null,
          moderation: null,
          paymentId: null,
          createdAt: 1,
          updatedAt: 2,
          deletedAt: null,
          isWaiting: false,
        },
        titles: [],
        approved: null,
      };
      return Response.json({ ok });
    }
    if (call === "records.run_action") {
      sent.push(input);
      changed = true;
      return Response.json({ refused: { code: "condition", message: "The group changed." } });
    }
    return Response.json({ ok: [] });
  });
  return sent;
}

it("requires staff to save or discard a booking edit before confirming the group", async () => {
  openBooking();
  const booking = await screen.findByDisplayValue("Group of 12", {}, { timeout: 4000 });
  fireEvent.input(booking, { target: { value: "Group of 15" } });
  expect(screen.getByRole("button", { name: confirm.label }).matches(":disabled")).toBe(true);
  fireEvent.input(booking, { target: { value: "Group of 12" } });
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(await screen.findByRole("dialog", { name: confirm.label })).toBeTruthy();
});

it("does not let the same confirmation retry against a colleague's larger booking", async () => {
  const sent = openBooking();
  fireEvent.click(await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 }));
  const dialog = within(await screen.findByRole("dialog", { name: confirm.label }));
  fireEvent.input(dialog.getByRole("textbox"), { target: { value: "Asha" } });
  fireEvent.click(dialog.getByRole("button", { name: confirm.label }));
  await screen.findByDisplayValue("Group of 20");
  expect(sent).toMatchObject([{ id: "class", version: "one", input: { guide: "Asha" } }]);
  expect(dialog.queryByRole("button", { name: confirm.label })).toBeNull();
});

function openEvent() {
  const events: Collection = {
    ...bookings,
    made: "content",
    name: "events",
    fields: { title: { kind: "text", translated: true }, day: { kind: "date" } },
    actions: [{ ...confirm, input: { day: { kind: "date", label: "Visit day" } } }],
  };
  const state = {
    ...stateAt(7),
    changed: ["en", "fr"],
    published: [
      { language: "en", page: null },
      { language: "fr", page: null },
    ],
  };
  const article = opened(
    state,
    { title: "Class", day: "2027-04-29" },
    { title: "Cours", day: "2027-04-29" },
  );
  const online: Answer<"content.online"> = {
    languages: article.languages.map((row) => ({
      ...row,
      actions: ["confirm"],
      values: { ...row.values, day: "2027-04-15" },
    })),
    titles: [],
  };
  const sent = Promise.withResolvers<Question<"content.run_action">>();
  renderStudio("content/events/class?language=fr", ({ call, input }) => {
    if (call === "staff.me") return Response.json({ ok: member });
    if (call === "studio.open")
      return Response.json({
        ok: { ...site, shop: null, collections: [events], languages: ["en", "fr"] },
      });
    if (call === "content.open") return Response.json({ ok: { ...article, actions: ["confirm"] } });
    if (call === "content.online") return Response.json({ ok: online });
    if (call === "content.unfinished")
      return Response.json({ ok: { paths: [], missing: [], isShown: true } });
    if (call === "content.run_action") {
      sent.resolve(input);
      return Response.json({ ok: { message: "Confirmed" } });
    }
    return Response.json({ ok: [] });
  });
  return sent;
}

it("offers the published day and sends it with the selected translation and revision", async () => {
  const sent = openEvent();
  fireEvent.click(await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 }));
  fireEvent.click(screen.getByRole("button", { name: /15.*2027/u }));
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(await sent.promise).toEqual({
    collection: "events",
    id: "class",
    action: "confirm",
    revision: "7",
    language: "fr",
    input: { day: "2027-04-15" },
  });
});

it("does not carry a French confirmation over to the English translation", async () => {
  openEvent();
  fireEvent.click(await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 }));
  fireEvent.click(screen.getByRole("button", { name: /15.*2027/u }));
  fireEvent.click(screen.getByRole("button", { name: /^English/u }));
  await screen.findByDisplayValue("Class");
  expect(screen.queryByRole("textbox", { name: /Visit day/u })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(screen.getByRole("textbox", { name: /Visit day/u })).toHaveProperty("value", "");
});
