import { chromium, expect } from "@playwright/test";
import { createStaffClient } from "@repo/staff-client";
import { it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "../../node/built-site";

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
  component: () => <Link from={Route.fullPath} to="." search={{tab:"schedule"}}>Schedule</Link>,
});
`,
  });
  const { address, runtime } = await openBuiltSite(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(address + "/?token=secret", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Open invitation" }).click();
  await page.getByRole("link", { name: "Schedule" }).click();
  await page.waitForURL("**/invitation/private?tab=schedule", { waitUntil: "networkidle" });
  const report = await staff.call("visits.look", { period: "today" });
  expect(report.now).toEqual({ views: 2, visits: 1 });
  expect(report.pages).toEqual([
    { name: "/", count: 1 },
    { name: "/invitation/…", count: 1 },
  ]);
  expect(await page.context().cookies()).toEqual([]);
}, 60_000);
