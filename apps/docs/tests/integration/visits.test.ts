/// <reference types="@cloudflare/workers-types" />
import { expect, it } from "vitest";

import { local } from "../local";

it("lets a reader follow the tracked link to the clinic's opening hours", async () => {
  const reader = await local.visitor();
  const home = await reader.fetch("/");
  expect(home.status).toBe(200);
  let path = "";
  const links = new HTMLRewriter().on('a[data-pakshi-target="opening-hours"]', {
    element(link) {
      path = link.getAttribute("href") ?? "";
    },
  });
  await links.transform(home).text();
  expect(path).toBe("/hours");
  const hours = await reader.fetch(path);
  expect(hours.status).toBe(200);
  expect(await hours.text()).toContain("Monday to Friday, 9 am to 5 pm.");
});
