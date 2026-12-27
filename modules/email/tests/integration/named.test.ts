import { expect, it } from "vitest";

import { asEditor, openSite } from "../site.ts";

const confirmation = {
  title: "Booking confirmation",
  when: "A student books a place.",
  revision: 1,
  editable: ["subject", "opening"],
  example: { student: "Lee", seats: 2 },
  defaults: {
    en: {
      subject: "You're booked",
      heading: "Confirmed",
      opening: "Hi {student}",
      facts: { seats: "Seats" },
    },
    fr: {
      subject: "Réservation",
      heading: "Confirmé",
      opening: "Bonjour {student}",
      facts: { seats: "Places" },
    },
  },
} as const;

const tutor = {
  title: "Tutor notice",
  when: "A student joins the class.",
  revision: 1,
  editable: [],
  example: { student: "Lee" },
  defaults: {
    en: {
      subject: "New student",
      heading: "Register",
      opening: "Prepare the studio.",
      facts: { student: "Student" },
    },
  },
} as const;

const messages = { "booking.confirmed": confirmation, "booking.tutor": tutor };
const booking = {
  to: "ada@home.example",
  message: "booking.confirmed",
  once: "booking-17",
  values: { student: "Ada", seats: 1 },
  language: "fr",
  replyTo: null,
  unsubscribe: null,
};
const notice = {
  ...booking,
  message: "booking.tutor",
  to: "sam@school.example",
  values: { student: "Ada" },
};

it("sends the confirmation and tutor notice once each for the same booking", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  await Promise.all(
    [booking, notice, booking, notice].map((input) => site.ask("email.send_named", input)),
  );
  const inbox = await site.emails();
  expect(inbox.toSorted((a, b) => a.to.localeCompare(b.to))).toMatchObject([
    {
      to: booking.to,
      subject: "Réservation",
      text: expect.stringContaining("Bonjour Ada\n\nPlaces\n1"),
    },
    { to: notice.to, subject: "New student", text: expect.stringContaining("Student\nAda") },
  ]);
});

it("refuses to redirect a retry without disclosing the original address", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  await site.ask("email.send_named", booking);
  const changed = await site.ask("email.send_named", { ...booking, to: "another@home.example" });
  expect(changed).toMatchObject({ refused: { code: "condition", fields: ["to"] } });
  expect(JSON.stringify(changed)).not.toContain("@home.example");
  expect(await site.emails()).toMatchObject([{ to: booking.to }]);
});

it("rejects missing facts before taking the booking key", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  expect(
    await site.ask("email.send_named", { ...booking, values: { student: "Ada" } }),
  ).toMatchObject({
    refused: { code: "invalid", fields: ["values.seats"] },
  });
  expect(await site.emails()).toEqual([]);
  await site.ask("email.send_named", booking);
  expect(await site.emails()).toMatchObject([{ to: booking.to }]);
});

it("keeps the original confirmation through a failed delivery and a new release", async () => {
  let busy = true;
  const received: EmailMessageBuilder[] = [];
  const site = await openSite({
    binding: {
      send: async (email) => {
        if (busy) throw Object.assign(new Error("Busy"), { code: "E_RATE_LIMIT_EXCEEDED" });
        received.push(email);
      },
    },
  });
  await site.publishMessages(messages);
  await site.ask("email.send_named", booking);
  const [pending] = site.queue;
  expect(await site.deliver(pending!)).toBe(false);
  expect(received).toEqual([]);
  await site.publishMessages({
    ...messages,
    "booking.confirmed": {
      ...confirmation,
      revision: 2,
      defaults: { en: { ...confirmation.defaults.en, subject: "New confirmation" } },
    },
  });
  busy = false;
  await site.ask("email.send_named", booking);
  await site.deliverAll();
  expect(received).toMatchObject([
    { to: booking.to, subject: "Réservation", text: expect.stringContaining("Places\n1") },
  ]);
});

it("checks staff preferences again at delivery and keeps the original permission on retry", async () => {
  const staff = [
    { email: "tutor@school.example", language: null, permissions: ["people.read"] as const },
    { email: "former@school.example", language: null, permissions: ["people.read"] as const },
  ];
  const site = await openSite({ staff });
  await site.publishMessages(messages);
  const request = { ...notice, to: { staff: "people.read" } };
  await site.ask("email.send_named", request);
  staff.pop();
  expect(await site.emails()).toMatchObject([
    { to: "tutor@school.example", subject: "New student" },
  ]);
  expect(
    await site.ask("email.send_named", { ...request, to: { staff: "people.edit" } }),
  ).toMatchObject({
    refused: { code: "condition" },
  });
});

type Site = Awaited<ReturnType<typeof openSite>>;

async function confirmationId(site: Site) {
  const list = await site.asStaff("email.list", {}, asEditor);
  const found = list.find(({ title }) => title === "Booking confirmation");
  if (!found) throw new Error("Booking confirmation is missing from the staff email list.");
  return found.id;
}

it("uses the French staff copy for preview and delivery while keeping the booked seats", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const id = await confirmationId(site);
  const opened = await site.asStaff("email.open", { id }, asEditor);
  expect(opened.places).toEqual(["subject", "opening"]);
  expect(opened.languages).toMatchObject([
    { language: "en", pakshis: { opening: "Hi {student}" } },
    { language: "fr", pakshis: { opening: "Bonjour {student}" } },
  ]);
  const heading = { from: null, to: "Annulé" };
  expect(
    await site.ask("email.change", { id, texts: { fr: { heading } } }, asEditor),
  ).toMatchObject({ refused: { code: "invalid" } });
  const opening = { from: null, to: "Bienvenue {student}" };
  await site.asStaff("email.change", { id, texts: { fr: { opening } } }, asEditor);
  const preview = await site.asStaff("email.preview", { id, language: "fr" }, asEditor);
  expect(preview.text).toContain("Bienvenue Lee\n\nPlaces\n2");
  await site.ask("email.send_named", booking);
  await site.ask("email.send_named", { ...booking, language: "en", once: "booking-18" });
  expect(await site.emails()).toMatchObject([
    {
      text: expect.stringContaining("Bienvenue Ada\n\nPlaces\n1"),
      html: expect.stringContaining("Bienvenue Ada"),
    },
    { text: expect.stringContaining("Hi Ada\n\nSeats\n1") },
  ]);
});

it("keeps queued words but rejects old edits after the author revises the message", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const id = await confirmationId(site);
  const edit = { id, texts: { fr: { subject: { from: null, to: "Ancienne réservation" } } } };
  await site.asStaff("email.change", edit, asEditor);
  await site.ask("email.send_named", booking);
  await site.publishMessages({
    ...messages,
    "booking.confirmed": { ...confirmation, revision: 2 },
  });
  expect(await site.ask("email.change", edit, asEditor)).toMatchObject({
    refused: { code: "not_found" },
  });
  await site.ask("email.send_named", booking);
  await site.ask("email.send_named", { ...booking, once: "booking-18" });
  expect(await site.emails()).toMatchObject([
    { subject: "Ancienne réservation" },
    { subject: "Réservation" },
  ]);
});
