import { expect, it } from "vitest";

import { openHome } from "../../src/pages";
import { local } from "../local";

it("shows the published hours and both versions of a notice in staff order", async () => {
  const reader = await local.visitor();
  const home = () => reader.run(() => openHome());
  expect((await home()).links).toEqual([]);
  await local.publish("home", {
    headline: "Summer hours",
    hours: [
      { day: "Friday", opens: "09:00", closes: "17:00" },
      { day: "Monday", opens: "10:00", closes: "15:00" },
    ],
    notices: [
      { type: "announcement", heading: "Walk-ins", caption: "Use the east entrance." },
      { type: "banner", caption: "Bring your referral." },
    ],
  });
  expect((await home()).links).toMatchObject([{ url: expect.stringMatching(/\/$/u) }]);
  const page = await reader.fetch("/");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toMatch(/Summer hours.*Friday.*09:00.*Monday.*10:00/su);
  expect(html).toMatch(/Walk-ins.*Use the east entrance.*Bring your referral/su);
});
