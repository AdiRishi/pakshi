import { pageAgent } from "@repo/ui";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { member, renderStudio, site } from "../studio.tsx";

it("lets an analyst save the displayed event breakdown and warns when the next read fails", async () => {
  let online = true;
  renderStudio("visits?explore=true", (asked) => {
    switch (asked.call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["website.analytics"] } });
      case "studio.open":
        return Response.json({ ok: site });
      case "visits.look":
        return Response.json({
          ok: {
            status: "disabled",
            timeZone: site.timeZone,
            latestAt: null,
            refreshedAt: null,
            first: "2026-01-01",
            last: "2026-01-31",
          },
        });
      case "visits.dashboards":
        return Response.json({ ok: { saved: [], events: {}, identity: true } });
      case "visits.save_dashboard":
        return Response.json({
          ok: { id: "classes", revision: 1, dashboard: asked.input.dashboard },
        });
      case "visits.explore":
        return Response.json({
          ok: online
            ? {
                status: "ready",
                timeZone: "Europe/London",
                mixedTimeZones: false,
                refreshedAt: 1791072000000,
                latestAt: 1791072000000,
                linked: true,
                events: ["custom.lesson.started"],
                properties: ["level"],
                series: [
                  { rows: [{ label: "custom.lesson.started", count: 32, paid: [] }], omitted: 0 },
                ],
              }
            : { status: "unavailable", series: null },
        });
      default:
        return Response.json({ ok: [] });
    }
  });
  await screen.findByText("custom.lesson.started", {}, { timeout: 4000 });
  expect(screen.getByText("32")).toBeTruthy();
  const result = await pageAgent().act({
    steps: [{ ref: "Dashboard name", action: "setValue", args: ["Courses"] }],
  });
  expect(result.ok).toBe(true);
  fireEvent.click(await screen.findByRole("button", { name: "Save dashboard" }));
  await screen.findByText("Dashboard saved");
  online = false;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("The events couldn't be read");
  expect(screen.queryByText("32")).toBeNull();
  expect(screen.getByDisplayValue("Courses")).toBeTruthy();
});
