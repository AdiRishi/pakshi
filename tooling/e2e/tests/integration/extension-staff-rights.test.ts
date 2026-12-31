import { defineSite } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { openAs, owner, rehearsals } from "./rehearsals.ts";

const site = defineSite({
  name: "Opera society",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {},
  extensions: { rooms: rehearsals({}) },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("lets the opera secretary approve a rehearsal once without editing bookings", async () => {
  const visitor = await local.visitor();
  const { id } = await visitor.run(() => site.extensions.rooms.book("Mira"));
  const booking = { collection: "rehearsals/bookings", id };
  await owner.call("staff.save_role", {
    id: "secretary",
    label: "Secretary",
    can: ["rehearsals/bookings.read", "rehearsals/bookings.approve"],
  });
  const secretary = await openAs("secretary");
  const open = async () => (await secretary.call("records.open", booking)).record;
  const { version, actions } = await open();
  expect(actions).toEqual(["rehearsals/approve"]);
  await expect(
    secretary.call("records.change", {
      ...booking,
      version,
      values: { singer: "Ella" },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const input = { ...booking, action: "rehearsals/approve", version, language: "en-GB", input: {} };
  expect(await secretary.call("records.run_action", input)).toEqual({
    message: "Rehearsal approved.",
  });
  const approved = await open();
  expect(approved).toMatchObject({ values: { approved: true, singer: "Mira" }, actions: [] });
  await expect(
    secretary.call("records.run_action", { ...input, version: approved.version }),
  ).rejects.toMatchObject({ code: "condition" });
});
