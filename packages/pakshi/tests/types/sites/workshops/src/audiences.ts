import { content, defineSite, field, form, records } from "pakshi";

const workshopId = field.reference({ to: "workshops" });
const email = field.text({ format: "email" });
const site = defineSite({
  name: "Workshops",
  languages: ["en-AU"],
  timeZone: "Australia/Sydney",
  email: { from: "desk@school.example" },
  accounts: { join: "anyone" },
  data: {
    workshops: records({ fields: { name: field.text() } }),
    enquiries: form({ fields: { email } }),
    bookings: records({
      owned: true,
      whenAccountDeleted: "keep",
      fields: {
        workshopId,
        attendeeId: field.account(),
        confirmed: field.boolean(),
        name: field.text(),
        phone: field.text({ format: "phone" }),
        emergency: field.text({ format: "email", private: true }),
        internal: field.text({ format: "email", staff: "hidden", optional: true }),
        details: field.group({ fields: { email, notes: field.text({ private: true }) } }),
      },
    }),
    archive: records({ staff: "hidden", fields: { email } }),
    articles: content({ fields: { email } }),
  },
  permissions: { "bookings.email": "Email attendees" },
});

const options = { label: "Attendees", needs: "bookings.email" } as const;
const bookings = {
  ...options,
  collection: "bookings",
  where: () => ({ confirmed: true }),
} as const;

const enquiries = { ...options, collection: "enquiries", where: () => ({}) } as const;
site.audience("guests", { ...enquiries, to: "email" });
site.audience("owners", { ...bookings, to: "accountId" });
site.audience("attendees", {
  ...options,
  input: { workshopId },
  collection: "bookings",
  where: ({ input }) => ({ workshopId: input.workshopId, confirmed: true }),
  to: "attendeeId",
});
site.audience("staff", { ...options, recipients: ({ staff }) => [{ email: staff.email }] });
site.audience("invite", {
  ...options,
  input: { attendeeId: field.account() },
  recipients: async ({ input }) => [{ accountId: input.attendeeId }],
});
site.audience("confirmed", {
  ...options,
  input: { workshopId },
  async *recipients({ data, staff, input }) {
    if (!staff.can("bookings.read")) return;
    const where = { workshopId: input.workshopId, confirmed: true };
    for await (const row of data.bookings.all({ where })) {
      yield { accountId: row.attendeeId };
      yield { email: row.details.email };
      // @ts-expect-error A retained booking may have lost its owner.
      row.accountId.trim();
      // @ts-expect-error Private fields stay private inside groups.
      row.details.notes.trim();
      // @ts-expect-error Staff cannot read this field.
      row.internal.trim();
      // @ts-expect-error A private address cannot be read here.
      row.emergency.trim();
    }
    for await (const workshop of data.workshops.all()) workshop.name.trim();
    // @ts-expect-error A reader cannot write.
    data.bookings.create({});
    // @ts-expect-error This collection is hidden from staff.
    data.archive.all();
    // @ts-expect-error A hidden field cannot be used as a predicate.
    data.bookings.all({ where: { ...where, internal: "desk@example.org" } });
    // @ts-expect-error A private address cannot be used as a predicate.
    data.bookings.all({ where: { emergency: "desk@example.org" } });
    // @ts-expect-error Only site permissions are available.
    staff.can("bookings.send");
    // @ts-expect-error Only the declared input is available.
    input.sessionId.trim();
  },
});

// @ts-expect-error Plain text is not an email destination.
site.audience("plain", { ...bookings, to: "name" });
// @ts-expect-error A phone number is not an email destination.
site.audience("phone", { ...bookings, to: "phone" });
// @ts-expect-error A workshop reference is not an account.
site.audience("reference", { ...bookings, to: "workshopId" });
// @ts-expect-error The email field belongs to another collection.
site.audience("other", { ...bookings, to: "email" });
// @ts-expect-error Only owned collections have an owner.
site.audience("owner", { ...enquiries, to: "accountId" });
// @ts-expect-error Staff cannot choose a hidden destination.
site.audience("hidden", { ...bookings, to: "internal" });
// @ts-expect-error Staff cannot choose a private destination.
site.audience("private", { ...bookings, to: "emergency" });
// @ts-expect-error Hidden collections cannot supply destinations.
site.audience("archive", { ...options, collection: "archive", where: () => ({}), to: "email" });
// @ts-expect-error Editorial content is not a list of recipients.
site.audience("articles", { ...options, collection: "articles", where: () => ({}), to: "email" });
const privateFilter = () => ({ confirmed: true, emergency: "a" });
// @ts-expect-error A collection audience cannot filter on private fields.
site.audience("private filter", { ...bookings, to: "attendeeId", where: privateFilter });
// @ts-expect-error The confirmation filter takes a boolean.
site.audience("filter", { ...bookings, to: "attendeeId", where: () => ({ confirmed: "yes" }) });
// @ts-expect-error This grant does not exist.
site.audience("grant", { ...options, needs: "bookings.send", recipients: () => [] });
const missing = { roomId: field.reference({ to: "rooms" }) };
// @ts-expect-error The input points at an unknown collection.
site.audience("input", { ...options, input: missing, recipients: () => [] });
const hidden = { archiveId: field.reference({ to: "archive" }) };
// @ts-expect-error Staff cannot choose a record from a hidden collection.
site.audience("archived", { ...options, input: hidden, recipients: () => [] });
const mixed = { ...bookings, to: "attendeeId", recipients: () => [] } as const;
// @ts-expect-error A recipient function replaces all three collection options.
site.audience("mixed", mixed);
// @ts-expect-error Each recipient names just one destination.
site.audience("ambiguous", { ...options, recipients: () => [{ accountId: "1", email: "a" }] });
