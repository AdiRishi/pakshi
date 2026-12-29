import { StaffRefusal } from "@repo/staff-client";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import { publishGuide } from "../support/guide.ts";
import { openAsOwner, openSite, openStudio, siteOf, studioAddress } from "../support/studio.ts";
import { openVisitor } from "../support/visitor.ts";
import { openDeployer } from "./deployer.ts";

it("lets the first owner in with a link from the command line", async () => {
  await openSite(siteOf({}));
  await expect(openStudio().call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  const studio = await openAsOwner("Olga");
  expect(await studio.call("staff.me", {})).toMatchObject({ name: "Olga", role: { id: "owner" } });
  await expect(
    studio.call("staff.invite", { email: "olga@site.example", role: "editor" }),
  ).rejects.toThrow(StaffRefusal);
});

it("lets nobody in who has the stored hash of a password, and not the password", async () => {
  await openSite(siteOf({}));
  await openAsOwner("Olga");
  const [found] = await rows("SELECT password FROM staff_accounts");
  const [salt, key] = String(found?.["password"]).split(":");
  const response = await openStudio().send("/staff/sign-in", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Pakshi-Made-Keys": JSON.stringify([{ salt, key }]),
    },
    body: JSON.stringify({
      call: "sign_in.start",
      input: { email: "olga@site.example", password: "a guess that is wrong" },
    }),
  });
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(await response.text()).not.toContain('"answer"');
});

it("never shows the salt of a password, however somebody asks, and counts each attempt", async () => {
  await openSite(siteOf({}));
  await openAsOwner("Olga");
  const [found] = await rows("SELECT password FROM staff_accounts");
  const [salt = ""] = String(found?.["password"]).split(":");
  const guess = JSON.stringify({
    call: "sign_in.start",
    input: { email: "olga@site.example", password: "a guess that is wrong" },
  });
  const ask = async (path: string, body: string | FormData) => {
    const response = await openStudio().send(path, { method: "POST", body });
    const text = await response.text();
    expect(text).not.toContain(salt);
    expect([...response.headers.keys()].join()).not.toContain("pakshi-wanted");
    return text;
  };
  const form = new FormData();
  form.set("call", guess);
  expect(await ask("/staff/sign-in", form)).toContain("refused");
  await rows("DELETE FROM pakshi_limits");
  const spellings = ["/staff/sign-in/", "/Staff/Sign-In", "/staff/sign%2Din", "//staff/sign-in"];
  for (const path of spellings) expect(await ask(path, guess)).toContain("refused");
  const [counted] = await rows("SELECT max(count) AS most FROM pakshi_limits");
  expect(counted).toEqual({ most: spellings.length });
});

it("reads no long message of somebody whom nobody knows", async () => {
  await openSite(siteOf({}));
  const input = { email: "olga@site.example", password: "x".repeat(20_000) };
  const response = await openStudio().send("/staff/sign-in", {
    method: "POST",
    body: JSON.stringify({ call: "sign_in.start", input }),
  });
  expect(await response.text()).toContain("This request can't be read.");
});

it("signs everybody out with another key for the site", async () => {
  await openSite(siteOf({}));
  const studio = await openAsOwner("Olga");
  expect(
    (
      await (
        await openDeployer(studioAddress)
      ).post("/deploy/key", JSON.stringify({ duringRewind: false }))
    ).status,
  ).toBe(204);
  await expect(studio.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  await studio.signIn("sign_in.start", {
    email: "olga@site.example",
    password: "correct horse battery",
  });
  expect(await studio.call("staff.me", {})).toMatchObject({ name: "Olga" });
});

it("sends another code after the site got another key", async () => {
  await openSite(siteOf({ accounts: { join: "anyone", signInWith: ["email"], fields: {} } }));
  const email = "asha@home.example";
  const visitor = openVisitor();
  await visitor.requestCode(email);
  const deployer = await openDeployer(studioAddress);
  expect((await deployer.post("/deploy/key", JSON.stringify({ duringRewind: false }))).status).toBe(
    204,
  );
  const fresh = await visitor.requestCode(email);
  const signedIn = await visitor.visit("/sign-in/code", fresh);
  expect(signedIn.headers.get("Location")).toBe("https://site.example/");
  expect(visitor.session()).toBeTruthy();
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
  const url = await publishGuide();
  const studio = openStudio();
  expect((await studio.get("/simulation/studio")).status).toBe(404);
  expect((await studio.get(url)).status).toBe(404);

  const local = "http://127.0.0.1:8787";
  const opened = studio.keep(await studio.get("/simulation/studio", local));
  expect(opened.headers.get("Location")).toBe(`${local}/studio/`);
  expect(await (await studio.get(url, local)).text()).toBe("%PDF-1.4");
});
