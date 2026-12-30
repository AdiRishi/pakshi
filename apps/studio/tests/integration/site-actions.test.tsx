import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
  todo: { title: "Group of 12" },
  views: [],
  columns: ["title"],
  filters: ["title"],
  showIf: {},
};

function openBooking(waitingAfterConfirmation?: Promise<Response>) {
  let changed = false;
  const sent: Question<"records.run_action">[] = [];
  renderStudio("records/bookings/class", ({ call, input }) => {
    if (call === "staff.me") return Response.json({ ok: member });
    if (call === "studio.open")
      return Response.json({ ok: { ...site, shop: null, collections: [bookings] } });
    if (call === "attention.waiting" && changed && waitingAfterConfirmation)
      return waitingAfterConfirmation;
    if (call === "records.open") {
      const title = !changed
        ? "Group of 12"
        : waitingAfterConfirmation
          ? "Confirmed group of 12"
          : "Group of 20";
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
      if (waitingAfterConfirmation) return Response.json({ ok: { message: "Booking confirmed" } });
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

it("closes a successful confirmation while the menu counts are still refreshing", async () => {
  const counts = Promise.withResolvers<Response>();
  openBooking(counts.promise);
  fireEvent.click(await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 }));
  const dialog = within(await screen.findByRole("dialog", { name: confirm.label }));
  fireEvent.input(dialog.getByRole("textbox"), { target: { value: "Asha" } });
  fireEvent.click(dialog.getByRole("button", { name: confirm.label }));
  try {
    await screen.findByDisplayValue("Confirmed group of 12");
    expect(screen.queryByRole("dialog", { name: confirm.label })).toBeNull();
  } finally {
    counts.resolve(Response.json({ ok: [] }));
  }
});

function openEvent() {
  const events: Collection = {
    ...bookings,
    todo: null,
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
  let article = opened(
    state,
    { title: "Class", day: "2027-04-29" },
    { title: "Cours", day: "2027-04-29" },
  );
  let online: Answer<"content.online"> = {
    languages: article.languages.map((row) => ({
      ...row,
      actions: row.language === "fr" ? ["confirm"] : [],
      values: { ...row.values, day: "2027-04-15" },
    })),
    titles: [],
  };
  const sent = Promise.withResolvers<Question<"content.run_action">>();
  const refreshing = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  renderStudio("content/events/class?language=fr", ({ call, input }) => {
    if (call === "staff.me") return Response.json({ ok: member });
    if (call === "studio.open")
      return Response.json({
        ok: { ...site, shop: null, collections: [events], languages: ["en", "fr"] },
      });
    if (call === "content.open") return Response.json({ ok: article });
    if (call === "content.save_draft") {
      const saved = { ...state, revision: "8", draftRevision: "8", updatedAt: 8 };
      article = {
        ...article,
        state: saved,
        languages: article.languages.map((row) =>
          row.language === input.language
            ? { ...row, values: { ...row.values, ...input.values } }
            : row,
        ),
      };
      return Response.json({ ok: saved });
    }
    if (call === "content.online") {
      if (input.revision === "8") {
        refreshing.resolve();
        return resume.promise.then(() => Response.json({ ok: online }));
      }
      return Response.json({ ok: online });
    }
    if (call === "content.unfinished")
      return Response.json({ ok: { paths: [], missing: [], isShown: true } });
    if (call === "content.run_action") {
      if (input.revision !== article.state?.revision)
        return Response.json({ refused: { code: "condition", message: "The event changed." } });
      sent.resolve(input);
      return Response.json({ ok: { message: "Confirmed" } });
    }
    return Response.json({ ok: [] });
  });
  return {
    sent: sent.promise,
    editTitle: () => {
      fireEvent.input(screen.getByDisplayValue("Cours"), { target: { value: "Cours du soir" } });
      return refreshing.promise;
    },
    resume: resume.resolve,
    publishNewDay: () => {
      const day = "2027-05-20";
      article = opened(
        { ...state, revision: "9", updatedAt: 9, changed: [] },
        { title: "Class", day },
        { title: "Cours", day },
      );
      online = {
        ...online,
        languages: online.languages.map((row) => ({ ...row, values: { ...row.values, day } })),
      };
    },
  };
}

const waitForAction = () =>
  waitFor(() =>
    expect(screen.getByRole("button", { name: confirm.label }).matches(":disabled")).toBe(false),
  );

async function choosePublishedDay() {
  fireEvent.click(await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 }));
  fireEvent.click(screen.getByRole("button", { name: /15.*2027/u }));
}

it("offers the published day and sends it with the selected translation and revision", async () => {
  const { sent } = openEvent();
  await choosePublishedDay();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(await sent).toEqual({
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
  await choosePublishedDay();
  fireEvent.click(screen.getByRole("button", { name: /^English/u }));
  await screen.findByDisplayValue("Class");
  expect(screen.queryByRole("textbox", { name: /Visit day/u })).toBeNull();
  expect(screen.queryByRole("button", { name: confirm.label })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^French/u }));
  await screen.findByDisplayValue("Cours");
  expect(screen.queryByRole("textbox", { name: /Visit day/u })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(screen.getByRole("textbox", { name: /Visit day/u })).toHaveProperty("value", "");
});

it("keeps the published action visible but disabled while an autosave reloads it", async () => {
  const { editTitle, resume } = openEvent();
  await screen.findByRole("button", { name: confirm.label }, { timeout: 4000 });
  await editTitle();
  expect(screen.getByRole("button", { name: confirm.label }).matches(":disabled")).toBe(true);
  resume();
  await waitForAction();
});

it("keeps the chosen published day through the editor's own draft save", async () => {
  const { editTitle, resume, sent } = openEvent();
  await choosePublishedDay();
  await editTitle();
  expect(screen.getByRole("textbox", { name: /Visit day/u }).matches(":disabled")).toBe(true);
  resume();
  await waitForAction();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(await sent).toMatchObject({ revision: "8", language: "fr", input: { day: "2027-04-15" } });
});

it("requires a new choice after a colleague moves the published event", async () => {
  const { publishNewDay } = openEvent();
  await choosePublishedDay();
  publishNewDay();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  await screen.findByDisplayValue(/20.*2027/u);
  expect(screen.queryByRole("button", { name: confirm.label })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitForAction();
  fireEvent.click(screen.getByRole("button", { name: confirm.label }));
  expect(screen.getByRole("button", { name: /20.*2027/u })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: /Visit day/u })).toHaveProperty("value", "");
});

it("dismisses the confirmation when a reviewer loses approval without a booking change", async () => {
  const collection = "rehearsals/bookings";
  const approve = { ...confirm, label: "Approve rehearsal", name: "rehearsals/approve", input: {} };
  const grant = "rehearsals/bookings.approve";
  let granted = true;
  const submitted = Promise.withResolvers<Question<"records.run_action">>();
  renderStudio(`records/${encodeURIComponent(collection)}/class`, ({ call, input }) => {
    if (call === "staff.me") {
      const permissions = ["rehearsals/bookings.read", ...(granted ? [grant] : [])];
      return Response.json({ ok: { ...member, permissions } });
    }
    if (call === "studio.open") {
      const rooms: Collection = {
        ...bookings,
        name: collection,
        can: { ...bookings.can, change: false, create: false, delete: false },
        actions: granted ? [approve] : [],
      };
      return Response.json({ ok: { ...site, collections: [rooms] } });
    }
    if (call === "records.open") {
      const ok: Answer<"records.open"> = {
        record: {
          id: "class",
          version: "one",
          title: "Choir",
          values: { title: "Choir" },
          actions: granted ? [approve.name] : [],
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
      submitted.resolve(input);
      return Response.json({
        refused: { code: "not_allowed", message: "Your role doesn't include this." },
      });
    }
    return Response.json({ ok: [] });
  });
  fireEvent.click(await screen.findByRole("button", { name: approve.label }, { timeout: 4000 }));
  const dialog = await screen.findByRole("alertdialog");
  granted = false;
  fireEvent.click(within(dialog).getByRole("button", { name: approve.label }));
  expect(await submitted.promise).toMatchObject({
    collection,
    id: "class",
    action: approve.name,
    version: "one",
  });
  await screen.findByText("Your role doesn't include this.");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.queryByRole("button", { name: approve.label })).toBeNull();
});
