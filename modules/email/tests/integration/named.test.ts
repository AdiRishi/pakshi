import { assert, expect, it } from "vitest";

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

const linked = {
  ...confirmation,
  action: {
    labels: { en: "View booking", fr: "Voir la réservation" },
    exampleUrl: "https://school.example/bookings/sample",
  },
  layout: ["heading", "opening", "button", { facts: ["seats"] }],
} as const;
const actionUrl = "https://school.example/bookings/17";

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
    {
      to: notice.to,
      subject: "New student",
      text: expect.stringContaining("Student\nAda"),
      html: expect.stringContaining('lang="en"'),
    },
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
  const clock = { now: Date.now() };
  const received: EmailMessageBuilder[] = [];
  const site = await openSite({
    clock,
    binding: {
      send: async (email) => {
        if (busy) throw Object.assign(new Error("Busy"), { code: "E_RATE_LIMIT_EXCEEDED" });
        received.push(email);
      },
    },
  });
  await site.publishMessages({ "booking.confirmed": linked });
  await site.ask("email.send_named", { ...booking, actionUrl });
  const id = await confirmationId(site);
  const history = () => site.asStaff("email.history", { id }, asEditor);
  expect(await history()).toMatchObject([
    { template: id, state: "queued", language: "fr", attempts: 0 },
  ]);
  const [queued] = await history();
  assert.isDefined(queued);
  expect(queued.communication).toEqual(expect.any(String));
  const selection = { id, communication: queued.communication };
  await site.deliverAll();
  expect(await site.asStaff("email.summary", selection, asEditor)).toEqual([
    { state: "retrying", count: 1 },
  ]);
  expect(received).toEqual([]);
  expect(await history()).toMatchObject([{ state: "retrying", trouble: "service", attempts: 1 }]);
  await site.publishMessages(
    {
      ...messages,
      "booking.confirmed": {
        ...confirmation,
        revision: 2,
        defaults: { en: { ...confirmation.defaults.en, subject: "New confirmation" } },
      },
    },
    "The new school",
  );
  busy = false;
  clock.now += 20_000;
  await site.ask("email.send_named", booking);
  await site.deliverAll();
  expect(received).toMatchObject([
    {
      to: booking.to,
      subject: "Réservation",
      text: expect.stringContaining(
        "Voir la réservation\nhttps://school.example/bookings/17\n\nPlaces\n1",
      ),
      html: expect.stringContaining("Tom &amp; Asha"),
    },
  ]);
  expect(received[0]?.html).toContain('href="https://school.example/bookings/17"');
  expect(await history()).toMatchObject([
    {
      communication: queued.communication,
      id: queued.id,
      template: id,
      state: "accepted",
      attempts: 2,
    },
  ]);
  expect(await site.asStaff("email.summary", selection, asEditor)).toEqual([
    { state: "accepted", count: 1 },
  ]);
  const next = await confirmationId(site);
  expect(await site.asStaff("email.history", { id: next }, asEditor)).toEqual([]);
});

it("refuses to change the staff permission on a retry even if nobody has it", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const request = { ...notice, to: { staff: "people.read" } };
  expect(await site.ask("email.send_named", request)).toEqual({ ok: null });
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

const englishOnly = {
  "booking.confirmed": {
    ...confirmation,
    example: { student: "Lee", clay: 500 },
    defaults: { en: { ...confirmation.defaults.en, facts: { clay: "Clay in grams" } } },
  },
};

it("uses the fallback language for staff edits and numeric facts together", async () => {
  const site = await openSite();
  await site.publishMessages(englishOnly);
  const id = await confirmationId(site);
  const opening = { from: null, to: "Welcome {student}" };
  await site.asStaff("email.change", { id, texts: { en: { opening } } }, asEditor);
  await site.ask("email.send_named", { ...booking, values: { student: "Ada", clay: 1200 } });
  expect(await site.emails()).toMatchObject([
    { text: expect.stringContaining("Welcome Ada\n\nClay in grams\n1,200") },
  ]);
});

it("only offers, previews and saves languages the message declares", async () => {
  const site = await openSite();
  await site.publishMessages(englishOnly);
  const id = await confirmationId(site);
  const opened = await site.asStaff("email.open", { id }, asEditor);
  expect(opened.languages.map(({ language }) => language)).toEqual(["en"]);
  expect(await site.asStaff("email.list", {}, asEditor)).toContainEqual(
    expect.objectContaining({ id, languages: ["en"] }),
  );
  expect(await site.ask("email.preview", { id, language: "fr" }, asEditor)).toMatchObject({
    refused: { code: "not_found" },
  });
  const opening = { from: null, to: "Bienvenue {student}" };
  expect(
    await site.ask("email.change", { id, texts: { fr: { opening } } }, asEditor),
  ).toMatchObject({
    refused: { code: "not_found" },
  });
});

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

it("refuses unknown examples and never forwards a real customer's data in a test", async () => {
  const site = await openSite();
  const draft = { id: "accounts.parcel", language: "en" };
  expect(await site.ask("email.preview", { ...draft, example: "wrong" }, asEditor)).toMatchObject({
    refused: { code: "not_found" },
  });
  expect(
    await site.ask("email.send_to_myself", { ...draft, example: "latest" }, asEditor),
  ).toMatchObject({
    refused: { code: "invalid", fields: ["example"] },
  });
  expect(await site.emails()).toEqual([]);
});

it("tests a partial draft with the saved subject without publishing the new greeting", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const id = await confirmationId(site);
  await site.asStaff(
    "email.change",
    { id, texts: { fr: { subject: { from: null, to: "Atelier de mai" } } } },
    asEditor,
  );
  const draft = { id, language: "fr", texts: { opening: "À bientôt {student}" } };
  const shown = await site.asStaff("email.preview", draft, asEditor);
  expect(shown.subject).toBe("Atelier de mai");
  expect(shown.text).toContain("À bientôt Lee\n\nPlaces\n2");
  await site.asStaff("email.send_to_myself", draft, asEditor);
  await site.ask("email.send_named", booking);
  expect(await site.emails()).toMatchObject([
    { to: asEditor.staff.email, subject: shown.subject, html: shown.html, text: shown.text },
    { to: booking.to, subject: "Atelier de mai", text: expect.stringContaining("Bonjour Ada") },
  ]);
  expect(
    await site.asStaff("email.preview", { ...draft, texts: { subject: "" } }, asEditor),
  ).toMatchObject({ subject: "Réservation" });
});

it("falls back only where a release removed a token in published copy", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const id = await confirmationId(site);
  await site.asStaff(
    "email.change",
    {
      id,
      texts: {
        en: {
          subject: { from: null, to: "Reserved {seats} seats" },
          opening: { from: null, to: "See you soon {student}" },
        },
        fr: { subject: { from: null, to: "Bienvenue" } },
      },
    },
    asEditor,
  );
  await site.publishMessages(englishOnly);
  expect(await site.asStaff("email.open", { id }, asEditor)).toMatchObject({
    languages: [{ texts: { opening: "See you soon {student}" }, outdated: ["subject"] }],
  });
  const list = await site.asStaff("email.list", {}, asEditor);
  expect(list.find((one) => one.id === id)?.changed).toEqual(["en"]);
  await site.ask("email.send_named", { ...booking, values: { student: "Ada", clay: 500 } });
  expect(await site.emails()).toMatchObject([
    { subject: "You're booked", text: expect.stringContaining("See you soon Ada") },
  ]);
  await site.asStaff(
    "email.change",
    { id, texts: { en: { subject: { from: null, to: "Welcome {student}" } } } },
    asEditor,
  );
  expect(await site.asStaff("email.open", { id }, asEditor)).toMatchObject({
    languages: [{ outdated: [] }],
  });
});

it("retires staff placeholders when a row becomes optional", async () => {
  const site = await openSite();
  await site.publishMessages(messages);
  const id = await confirmationId(site);
  const subject = { from: null, to: "Reserved {seats} seats" };
  const opening = { from: null, to: "Welcome {student}" };
  await site.asStaff("email.change", { id, texts: { en: { subject, opening } } }, asEditor);
  await site.publishMessages({ "booking.confirmed": { ...confirmation, optional: ["seats"] } });
  expect(await site.asStaff("email.open", { id }, asEditor)).toMatchObject({
    values: [{ name: "student" }],
    languages: [{ outdated: ["subject"] }, { outdated: [] }],
  });
  expect(
    await site.ask("email.change", { id, texts: { en: { subject } } }, asEditor),
  ).toMatchObject({
    refused: { code: "invalid" },
  });
  await site.ask("email.send_named", { ...booking, language: "en", values: { student: "Ada" } });
  expect(await site.emails()).toMatchObject([
    { subject: "You're booked", text: expect.stringContaining("Welcome Ada") },
  ]);
});

it("omits absent table rows but still requires the total and validates supplied details", async () => {
  const site = await openSite();
  await site.publishMessages({
    "booking.confirmed": {
      ...confirmation,
      example: { ...confirmation.example, room: "A" },
      optional: ["room"],
      defaults: {
        en: { ...confirmation.defaults.en, facts: { room: "Room", seats: "Total seats" } },
      },
      layout: ["heading", "opening", { table: ["room"], total: "seats" }],
    },
  });
  for (const values of [
    { student: "Ada" },
    { seats: 1 },
    { ...booking.values, hall: "A" },
    { ...booking.values, room: " " },
    { ...booking.values, room: 2 },
  ]) {
    expect(await site.ask("email.send_named", { ...booking, values })).toMatchObject({
      refused: { code: "invalid" },
    });
  }
  await site.ask("email.send_named", booking);
  const [letter] = await site.emails();
  expect(letter?.text).toContain("Hi Ada\n\nTotal seats: 1");
  expect(letter?.html).toContain("Total seats");
  expect(letter?.html).not.toMatch(/Room|\{room\}/u);
});

it("keeps the French greeting and receipt order with or without a room", async () => {
  const site = await openSite();
  const receipt = {
    ...confirmation,
    action: linked.action,
    optional: ["room"],
    example: { ...confirmation.example, amount: "120 EUR", room: "A" },
    layout: [
      "heading",
      { table: ["seats"], total: "amount" },
      "opening",
      "button",
      { facts: ["room"] },
      "note",
    ],
    defaults: {
      en: {
        ...confirmation.defaults.en,
        facts: { seats: "Seats", room: "Room", amount: "Paid" },
        note: "Bring an apron.",
      },
      fr: {
        ...confirmation.defaults.fr,
        facts: { room: "Salle", amount: "Montant payé", seats: "Places" },
        note: "Apportez un tablier.",
      },
    },
  } as const;
  await site.publishMessages({ "booking.confirmed": receipt });
  const id = await confirmationId(site);
  const opening = { from: null, to: "Bienvenue {student}" };
  await site.asStaff("email.change", { id, texts: { fr: { opening } } }, asEditor);
  const draft = { id, language: "fr", texts: { opening: "Merci !" } };
  expect(
    await site.ask("email.preview", { ...draft, texts: { button: "Annuler" } }, asEditor),
  ).toMatchObject({ refused: { code: "invalid" } });
  const preview = await site.asStaff("email.preview", draft, asEditor);
  expect(preview.text).toContain(
    "Confirmé\n\nPlaces: 2\nMontant payé: 120 EUR\n\nMerci !\n\nVoir la réservation\nhttps://school.example/bookings/sample\n\nSalle\nA\n\nApportez un tablier.",
  );
  expect(preview.html).toMatch(
    /Places.*Montant payé.*120 EUR.*Merci !.*Voir la réservation.*Salle/su,
  );
  expect(preview.html).toContain('href="https://school.example/bookings/sample"');
  await site.asStaff("email.send_to_myself", draft, asEditor);
  const values = { student: "<Ada>", seats: 1, amount: "60 EUR" };
  expect(await site.ask("email.send_named", { ...booking, values, actionUrl })).toEqual({
    ok: null,
  });
  await site.publishMessages({
    "booking.confirmed": {
      ...receipt,
      layout: [
        "heading",
        "opening",
        { facts: ["room", "seats"] },
        "note",
        { table: [], total: "amount" },
        "button",
      ],
    },
  });
  await site.ask("email.send_named", {
    ...booking,
    values: { ...values, room: "B" },
    once: "booking-18",
    actionUrl: "https://school.example/bookings/18",
  });
  const inbox = await site.emails();
  expect(inbox[1]?.html).not.toMatch(/Salle|\{room\}/u);
  expect(JSON.stringify(inbox.slice(1))).not.toContain(linked.action.exampleUrl);
  expect(inbox).toMatchObject([
    { to: asEditor.staff.email, text: preview.text, html: preview.html },
    {
      text: expect.stringContaining(
        "Places: 1\nMontant payé: 60 EUR\n\nBienvenue <Ada>\n\nVoir la réservation\nhttps://school.example/bookings/17\n\nApportez un tablier.",
      ),
      html: expect.stringMatching(
        /60 EUR.*Bienvenue &lt;Ada&gt;.*Voir la réservation.*Apportez un tablier/su,
      ),
    },
    {
      text: expect.stringContaining(
        "Bienvenue <Ada>\n\nSalle\nB\n\nPlaces\n1\n\nApportez un tablier.\n\nMontant payé: 60 EUR\n\nVoir la réservation\nhttps://school.example/bookings/18",
      ),
      html: expect.stringMatching(
        /Bienvenue &lt;Ada&gt;.*Salle.*Places.*60 EUR.*Voir la réservation/su,
      ),
    },
  ]);
});

it("links a site address in a moved opening but never a value supplied at send time", async () => {
  const site = await openSite();
  await site.publishMessages({
    "booking.confirmed": {
      ...confirmation,
      layout: ["heading", { facts: ["seats"] }, "opening"],
      defaults: {
        en: { ...confirmation.defaults.en, opening: "Hi {student}, see https://site.example/map." },
      },
    },
  });
  const student = "https://site.example/sign-out";
  await site.ask("email.send_named", { ...booking, values: { student, seats: 1 } });
  const [letter] = await site.emails();
  expect(letter?.text).toContain(
    "Seats\n1\n\nHi https://site.example/sign-out, see https://site.example/map.",
  );
  expect(letter?.html).toContain('href="https://site.example/map"');
  expect(letter?.html).not.toContain('href="https://site.example/sign-out"');
});

it("requires the booking destination before taking the key and rejects unexpected actions", async () => {
  const site = await openSite();
  await site.publishMessages({ ...messages, "booking.confirmed": linked });
  for (const input of [
    booking,
    { ...booking, actionUrl: "" },
    { ...booking, actionUrl: "/bookings/17" },
    { ...booking, actionUrl: "http://school.example/bookings/17" },
    { ...booking, actionUrl: "https://staff@school.example/bookings/17" },
    { ...notice, actionUrl },
  ]) {
    expect(await site.ask("email.send_named", input)).toMatchObject({
      refused: { code: "invalid", fields: ["actionUrl"] },
    });
  }
  expect(await site.emails()).toEqual([]);
  await site.ask("email.send_named", { ...booking, actionUrl });
  expect(await site.emails()).toMatchObject([
    {
      to: booking.to,
      text: expect.stringContaining("Voir la réservation\nhttps://school.example/bookings/17"),
    },
  ]);
});
