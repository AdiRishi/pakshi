import { StaffRefusal } from "@repo/staff-client";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openAsOwner, openSite, openStudio, siteOf, studioAddress } from "../support/studio.ts";

it("lets the first owner in with a link from the command line", async () => {
  await openSite(siteOf({}));
  await expect(openStudio().call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  const studio = await openAsOwner("Olga");
  expect(await studio.call("staff.me", {})).toMatchObject({ name: "Olga", role: { id: "owner" } });
  await expect(
    studio.call("staff.invite", { email: "olga@site.example", role: "editor" }),
  ).rejects.toThrow(StaffRefusal);
});

it("keeps Studio's requests and the site's apart", async () => {
  await openSite(siteOf({}));
  const site = exports.default({ props: { door: "site", release: 1 } });
  for (const path of ["/staff/call", "/staff/sign-in", "/studio/", "/simulation/studio"]) {
    const method = path.startsWith("/staff") ? "POST" : "GET";
    const answer = await site.fetch(new Request(studioAddress + path, { method }));
    expect(answer.status).toBe(404);
  }
  const page = await openStudio().get("/studio/invitation");
  expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
});

it("signs a developer in on their own computer only, and shows them the site's files", async () => {
  await openSite(siteOf({}));
  const file = "/pakshi/files/none/photo.jpg";
  const studio = openStudio();
  expect((await studio.get("/simulation/studio")).status).toBe(404);
  expect(await (await studio.get(file)).text()).toBe("Not found");

  const local = "http://127.0.0.1:8787";
  const opened = studio.keep(await studio.get("/simulation/studio", local));
  expect(opened.headers.get("Location")).toBe(`${local}/studio/`);
  expect(await (await studio.get(file, local)).text()).toBe("There is no such file.");
});
