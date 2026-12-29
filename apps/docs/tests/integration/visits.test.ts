import { expect, it } from "vitest";

import { local } from "../local";

it("lets a reader follow the home page link to the clinic's opening hours", async () => {
  const reader = await local.visitor(undefined, { headers: { "Sec-Fetch-Dest": "document" } });
  const home = await reader.fetch("/");
  expect(home.status).toBe(200);
  const link = /<a\b[^>]*href="([^"]+)"[^>]*>Opening hours<\/a>/u.exec(await home.text());
  expect.assert(link?.[1]);
  const hours = await reader.fetch(link[1], { headers: { "Sec-Fetch-Site": "same-origin" } });
  expect(hours.status).toBe(200);
  expect(await hours.text()).toContain("Monday to Friday, 9 am to 5 pm.");
});
