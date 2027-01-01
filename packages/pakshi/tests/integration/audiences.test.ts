import { checkDefinition } from "@repo/definition/check";
import { parseSiteDefinition } from "@repo/definition/schema";
import { field, records } from "@repo/module/site";
import { assert, expect, it } from "vitest";

import { defineSite, partsOfSite } from "../../src/define-site.ts";
import { endHandlers, startHandlers } from "../../src/handlers/loading.ts";

const school = () =>
  defineSite({
    name: "Workshops",
    timeZone: "Australia/Sydney",
    languages: ["en-AU"],
    email: { from: "desk@school.example" },
    accounts: { join: "anyone" },
    data: {
      workshops: records({ fields: { title: field.text() } }),
      bookings: records({
        fields: {
          workshopId: field.reference({ to: "workshops" }),
          guest: field.text({ format: "email", staff: "read", optional: true }),
          attendeeId: field.account(),
        },
      }),
    },
    permissions: { "bookings.email": "Email attendees" },
  });

const shared = {
  label: "Attendees",
  needs: "bookings.email",
  input: { workshopId: field.reference({ to: "workshops" }) },
} as const;

it("keeps the selectors executable and puts only their definitions in the release", async () => {
  const site = school();
  startHandlers("audiences");
  try {
    site.audience("guests", {
      ...shared,
      collection: "bookings",
      to: "guest",
      where: ({ input }) => ({ workshopId: input.workshopId }),
    });
    site.audience("members", {
      ...shared,
      async *recipients({ input, data, staff }) {
        if (!staff.can("bookings.email")) return;
        for await (const row of data.bookings.all({ where: { workshopId: input.workshopId } }))
          yield { accountId: row.attendeeId };
      },
    });
  } finally {
    endHandlers("audiences");
  }
  const { registry, definition } = partsOfSite(site);
  const release = parseSiteDefinition(JSON.stringify(definition));
  expect(checkDefinition(release)).toEqual([]);
  const metadata = { label: "Attendees", needs: ["bookings.email"], input: shared.input };
  expect(release.handlers.audiences).toEqual([
    { ...metadata, name: "guests", kind: "collection", collection: "bookings", to: "guest" },
    { ...metadata, name: "members", kind: "custom" },
  ]);
  const guests = registry.audiences.get("guests");
  const members = registry.audiences.get("members");
  assert(guests?.kind === "collection");
  assert(members?.kind === "custom");
  const input = { workshopId: "w1" };
  expect(guests.where({ input })).toEqual({ workshopId: "w1" });
  const selected = await members.recipients({
    input,
    staff: { id: "1", name: "Mira", email: "mira@school.example", can: () => true },
    data: {
      bookings: {
        async *all(options) {
          if (options?.where?.["workshopId"] === "w1") yield { attendeeId: "a1" };
        },
      },
    },
  });
  expect(await Array.fromAsync(selected)).toEqual([{ accountId: "a1" }]);
});

it("rejects duplicate names across both audience forms", () => {
  const site = school();
  startHandlers("audiences");
  try {
    site.audience("guests", { ...shared, recipients: () => [] });
    expect(() =>
      site.audience("guests", {
        ...shared,
        collection: "bookings",
        to: "guest",
        where: () => ({}),
      }),
    ).toThrow(/guests/u);
  } finally {
    endHandlers("audiences");
  }
});
