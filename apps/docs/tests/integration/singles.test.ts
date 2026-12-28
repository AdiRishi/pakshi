import { expect, it } from "vitest";

import { openHome } from "../../src/home";
import { local } from "../local";

it("shows the default headline before publication and the published hours in staff order", async () => {
  const reader = await local.visitor();
  expect(await reader.run(() => openHome())).toMatchObject({
    home: { headline: "Harbour Clinic" },
  });
  await local.publish("home", {
    headline: "Summer hours",
    hours: [
      { day: "Friday", opens: "09:00", closes: "17:00" },
      { day: "Monday", opens: "10:00", closes: "15:00" },
    ],
  });
  const page = await reader.fetch("/");
  expect(page.status).toBe(200);
  expect(await page.text()).toMatch(/Summer hours.*Friday.*09:00.*Monday.*10:00/su);
});
