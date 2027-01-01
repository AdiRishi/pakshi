import { join, resolve } from "node:path";

import { chromium, expect } from "@playwright/test";
import { startOfDay } from "@repo/definition/time";
import { readGuide } from "@repo/packaging/guide";
import { createStaffClient } from "@repo/staff-client";
import { it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

it("reports one visit to the clinic and a view of each page in the visits guide", async () => {
  const sdk = resolve("node_modules/pakshi/dist");
  const guide = await readGuide(join(sdk, "docs/visits.md"), sdk);
  const files = Object.fromEntries(
    [...guide]
      .filter(([path]) => path.startsWith("src/"))
      .map(([path, sample]) => [path, sample.code]),
  );
  const site = await buildSite(files);
  const { address, runtime } = await openBuiltSite({
    ...site,
    now: new Date(startOfDay("2027-04-20", "Europe/London")),
  });
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(address, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Opening hours" }).click();
  await expect(page).toHaveURL(address + "/hours");
  await expect(page.getByText("Monday to Friday, 9 am to 5 pm.")).toBeVisible();
  await expect
    .poll(() => staff.call("visits.look", { period: "today" }))
    .toMatchObject({
      now: { visits: 1, views: 2 },
      pages: [
        { name: "/", count: 1 },
        { name: "/hours", count: 1 },
      ],
    });
}, 60_000);

it("counts a document and an internal link as one visit without keeping the invitation", async () => {
  const site = await buildSite({
    "src/routes/index.tsx": `
import { createFileRoute, Link } from "@tanstack/react-router";
export const Route = createFileRoute("/")({
  component: () => <Link to="/invitation/$token" params={{token:"private"}}>Open invitation</Link>,
});
`,
    "src/routes/invitation.$token.tsx": `
import { createFileRoute, Link } from "@tanstack/react-router";
export const Route = createFileRoute("/invitation/$token")({
  component: () => <>
    <Link from={Route.fullPath} to="." search={{tab:"schedule"}}>Schedule</Link>
    <form><input defaultValue="secret" />
      <button type="button" id="private" data-pakshi-target="private" value="secret">
        <span>reader@example.org</span>
      </button>
    </form>
  </>,
});
`,
  });
  const { address, runtime } = await openBuiltSite(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const clicks: string[] = [];
  page.on("request", (request) => {
    if (request.url() === address + "/pakshi/visit" && request.postData()?.startsWith("{"))
      clicks.push(request.postData() ?? "");
  });
  await page.goto(address + "/?token=secret", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Open invitation" }).click();
  await page.getByRole("link", { name: "Schedule" }).click();
  await page.waitForURL("**/invitation/private?tab=schedule", { waitUntil: "networkidle" });
  const sent = page.waitForResponse("**/pakshi/visit", { timeout: 5000 });
  await page.getByText("reader@example.org").click();
  await sent;
  expect(clicks.map((text) => JSON.parse(text))).toEqual([
    { kind: "link.click", page: "/", target: "#1" },
    { kind: "link.click", page: "/invitation/…", target: "#1" },
    { kind: "button.click", page: "/invitation/…", target: "#1" },
  ]);
  const report = await staff.call("visits.look", { period: "today" });
  expect(report.now).toEqual({ views: 2, visits: 1 });
  expect(report.pages).toEqual([
    { name: "/", count: 1 },
    { name: "/invitation/…", count: 1 },
  ]);
  expect(await page.context().cookies()).toEqual([]);
}, 60_000);

it("uses a declared campaign and click label and only retains a cookie between consent and withdrawal", async () => {
  const site = await buildSite({
    "src/site.ts": `
import { defineSite, field, single } from "pakshi";
export const site = defineSite({
  name: "School", timeZone: "Europe/London", languages: ["en-GB"],
  data: { home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }) },
  analytics: { identity: "consent", campaigns: ["spring"], targets: ["enquire"] },
});
`,
    "src/routes/index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { setAnalyticsConsent } from "pakshi/react";
export const Route = createFileRoute("/")({
  component: () => <>
    <div data-pakshi-private>
      <button onClick={() => setAnalyticsConsent("allow")}>Allow history</button>
      <button onClick={() => setAnalyticsConsent("withdraw")}>Forget browser</button>
    </div>
    <button data-pakshi-target="enquire">Ask about a class</button>
  </>,
});
`,
  });
  const counts: string[] = [];
  const { address } = await openBuiltSite(site, async (bytes) => {
    const text = new TextDecoder().decode(bytes);
    if (text.includes('"visits.count"')) counts.push(text);
  });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const clicks: string[] = [];
  page.on("request", (request) => {
    if (request.url() === address + "/pakshi/visit") clicks.push(request.postData() ?? "");
  });
  const choose = async (name: string) => {
    const response = page.waitForResponse("**/pakshi/visit/consent");
    await page.getByRole("button", { name }).click();
    expect((await response).status()).toBe(204);
  };
  const open = (campaign: string) =>
    page.goto(address + "/?utm_campaign=" + campaign, { waitUntil: "networkidle" });
  await open("private");
  expect(await page.context().cookies()).toEqual([]);
  await choose("Allow history");
  expect(
    (await page.context().cookies()).map(({ name, httpOnly }) => ({ name, httpOnly })),
  ).toEqual([{ name: "pakshi-analytics", httpOnly: true }]);
  await open("spring");
  const clicked = page.waitForResponse("**/pakshi/visit");
  await page.getByText("Ask about a class").click();
  await clicked;
  await choose("Forget browser");
  await open("private");
  expect(await page.context().cookies()).toEqual([]);
  expect(counts.map((text) => text.includes('"analytics":'))).toEqual([false, true, false]);
  expect(counts.map((text) => text.includes('"campaign":"spring"'))).toEqual([false, true, false]);
  expect(counts.join("")).not.toContain("private");
  expect(clicks.map((text) => JSON.parse(text))).toEqual([
    { kind: "button.click", target: "enquire", page: "/" },
  ]);
}, 60_000);
