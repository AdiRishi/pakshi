import { expect, it } from "vitest";

import { book } from "../src/actions";
import { site } from "../src/site";
import { openSchool, placeAfter } from "./school";

const { local, student, publishClass } = await openSchool();
const timeZone = "America/Toronto";

it("refunds an open checkout paid after a call-off without confirming the place", async () => {
  const day = "2026-12-18";
  const evening = await publishClass("Winter voices", day);
  const mira = await student("mira", "GB");
  const checkout = placeAfter(await mira.run(() => book({ ...evening, who: "Mira", timeZone })));

  await local.press("classes", "call-off", evening.classId, { day, why: "I have lost my voice." });
  await local.pay(checkout);

  expect(await mira.run(() => site.data.bookings.count())).toBe(0);
  const [paid] = await mira.run(() => Array.fromAsync(site.payments.all()));
  expect(paid?.refunds).toMatchObject([{ amount: { text: "£10.00" } }]);

  await local.advance(evening.starts);
  const mail = (await local.emails()).filter(({ to }) => to === "mira@example.com");
  expect(mail.filter(({ subject }) => subject.startsWith("No class on"))).toMatchObject([
    {
      subject: expect.stringContaining("08:00"),
      text: expect.stringContaining("refund of £10.00"),
    },
  ]);
  expect(mail.some(({ subject }) => subject.includes("has a place"))).toBe(false);
  expect(mail.some(({ text }) => text.includes("https://zoom.example/winter-voices"))).toBe(false);
});
