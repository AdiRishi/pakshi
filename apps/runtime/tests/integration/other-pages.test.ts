import { DeploymentApi } from "@repo/definition/deployment-api";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { browserRoutes } from "../../src/routes/own-address.ts";
import { openAsOwner, openSite, siteOf, studioAddress } from "../support/studio.ts";

it("gives other pages only Studio's public files and country forms on every route", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  const request = async (url: string, method = "GET") => {
    const answer = await owner.request(url, {
      method,
      redirect: "manual",
      headers: { "Sec-Fetch-Site": "same-site" },
    });
    expect(answer.headers.getSetCookie()).toEqual([]);
    return answer;
  };
  for (const path of ["/", "/studio"]) {
    const redirect = await request(path);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("Location")).toBe("/studio/");
    expect(await redirect.text()).toBe("");
  }

  // The simulated Worker has no Studio assets.
  const invitation = await request("/studio/invitation");
  expect(invitation.status).toBe(404);
  expect(await invitation.text()).toContain("Studio");
  const frame = await request("/studio/page-frame");
  expect(frame.status).toBe(200);
  expect(frame.headers.get("Content-Type")).toContain("text/html");
  expect(frame.headers.get("Content-Security-Policy")).toContain("sandbox");
  expect(await frame.text()).toMatch(/<!doctype html>/iu);

  const form = await request("/pakshi/addresses/GB");
  expect(form.status).toBe(200);
  expect(await form.json()).toMatchObject({ country: "GB", needs: ["line1", "city", "postcode"] });

  const publicPaths = new Set(["/", "/studio", "/studio/*", "/pakshi/addresses/:country"]);
  const commands = Object.values(DeploymentApi.groups).flatMap(({ endpoints }) =>
    Object.values(endpoints),
  );
  for (const { method, path } of [
    ...commands,
    ...browserRoutes,
    { method: "GET", path: "/pakshi/files/one/a.pdf" },
  ]) {
    if (method === "GET" && publicPaths.has(path)) continue;
    const answer = await request(
      path.replaceAll(/:\w+/gu, "GB").replace("*", "invitation"),
      method,
    );
    expect({ method, path, status: answer.status, body: await answer.text() }).toEqual({
      method,
      path,
      status: 403,
      body: "",
    });
  }
});

it("accepts a staff change only from Studio, with Origin alone on older browsers", async () => {
  await openSite(siteOf({}));
  const owner = await openAsOwner();
  const change = (headers: Record<string, string>) =>
    owner.request("/staff/call", {
      method: "POST",
      headers,
      body: JSON.stringify({
        call: "staff.save_settings",
        input: { name: "Ada", getsEmails: true },
      }),
    });
  const others: Record<string, string>[] = [
    { "Sec-Fetch-Site": "same-site", Origin: studioAddress },
    { "Sec-Fetch-Site": "cross-site" },
    { Origin: "https://site.example" },
    { Origin: "null" },
    {},
  ];
  for (const headers of others) expect((await change(headers)).status).toBe(403);
  expect(await owner.call("staff.me", {})).toMatchObject({ name: "Olga" });
  expect((await change({ Origin: studioAddress })).status).toBe(200);
  expect(await owner.call("staff.me", {})).toMatchObject({ name: "Ada" });
});

it("only issues host-bound staff cookies outside local development", async () => {
  await openSite(siteOf({}));
  await openAsOwner();
  for (const origin of [studioAddress, "http://studio.example"]) {
    const answer = await exports.default.fetch(
      new Request(origin + "/staff/sign-in", {
        method: "POST",
        headers: { Origin: origin },
        body: JSON.stringify({
          call: "sign_in.start",
          input: { email: "olga@site.example", password: "correct horse battery" },
        }),
      }),
    );
    const cookies = answer.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Host-pakshi-staff\./u);
      expect(cookie).toMatch(/; Secure(?:;|$)/iu);
      expect(cookie).toMatch(/; Path=\/(?:;|$)/iu);
      expect(cookie).not.toMatch(/; Domain=/iu);
    }
  }
});
