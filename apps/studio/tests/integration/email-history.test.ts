import { hour } from "@repo/definition/time";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../src/api.ts";
import { member, renderStudio, site } from "./studio.tsx";

const refused = {
  id: "earliest",
  sequence: 1,
  communication: "concert",
  template: null,
  language: "en-GB",
  queuedAt: 1700000000000,
  updatedAt: 1700000000100,
  attempts: 1,
  state: "refused",
  test: false,
  trouble: "reader",
} satisfies Answer<"email.history">[number];
const recent = Array.from({ length: 100 }, (_, i) => ({
  ...refused,
  id: String(101 - i),
  sequence: 101 - i,
  state: "accepted" as const,
  trouble: null,
}));

it("finds a refusal behind 100 newer deliveries and opens the source in the same send", async () => {
  renderStudio<
    "staff.me" | "studio.open" | "email.list" | "email.history" | "email.source" | "email.summary"
  >("emails/history?list=look", ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({
          ok: { ...member, permissions: ["settings.edit", "bookings.read"] },
        });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            collections: [
              { name: "bookings", label: "Bookings", made: "records", can: { create: false } },
            ],
          },
        });
      case "email.list":
        return Response.json({ ok: [] });
      case "email.history":
        return Response.json({
          ok: input.problems || input.before?.sequence === 2 ? [refused] : recent,
        });
      case "email.summary":
        return Response.json({
          ok: [
            { state: "accepted", count: 100 },
            { state: "refused", count: 1 },
          ],
        });
      case "email.source":
        return Response.json({
          ok: input.delivery === refused.id ? { collection: "bookings", id: "saturday" } : null,
        });
    }
  });
  fireEvent.click(await screen.findByRole("link", { name: /Message of your website/u }));
  expect((await screen.findByRole("link", { name: "Open record" })).getAttribute("href")).toContain(
    "/records/bookings/saturday",
  );
  fireEvent.click(screen.getByRole("link", { name: "View this send" }));
  await screen.findByRole("heading", { name: "Send summary" });
  expect(location.search).toContain("communication=concert");
  await screen.findByText("100", { selector: "dd" });
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await screen.findByText("Refused", { selector: "td *" });
});

it("shows inactive saved wording and drops it if access is lost on reopening", async () => {
  let allowed = true;
  const message = {
    subject: "Rehearsal moved",
    html: '<html><head><meta http-equiv="refresh" content="0;url=https://example.test"></head><body><a href="https://example.test">Hall B</a><img src="https://example.test/pixel" onerror="alert(1)"><iframe src="https://example.test"></iframe></body></html>',
    text: "Use the side door.",
  };
  renderStudio("emails/history?open=earliest", ({ call }) => {
    if (call === "staff.me")
      return Response.json({
        ok: { ...member, permissions: ["settings.edit", "settings.email_copies"] },
      });
    if (call === "studio.open") return Response.json({ ok: site });
    if (call === "email.list") return Response.json({ ok: [] });
    if (call === "email.history") return Response.json({ ok: [refused] });
    if (call === "email.summary") return Response.json({ ok: [{ state: "refused", count: 1 }] });
    if (call === "email.source") return Response.json({ ok: null });
    if (call === "email.copy")
      return Response.json({
        ok: allowed
          ? { state: "available", message, omitted: true, expiresAt: Date.now() + hour }
          : { state: "unavailable" },
      });
    return Response.error();
  });
  fireEvent.click(await screen.findByRole("button", { name: "View saved copy" }));
  await screen.findByText(message.subject);
  expect(screen.queryByRole("link", { name: "Open record" })).toBeNull();
  const page = screen.getByTitle("Preview").getAttribute("srcdoc");
  expect(page).toContain("Hall B");
  expect(page).not.toMatch(/example\.test|onerror|iframe/iu);
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  await screen.findByText(message.text);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  allowed = false;
  fireEvent.click(await screen.findByRole("link", { name: /Message of your website/u }));
  fireEvent.click(await screen.findByRole("button", { name: "View saved copy" }));
  await screen.findByText(/This copy is missing/u);
  expect(screen.queryByText(message.subject)).toBeNull();
  expect(screen.queryByText(message.text)).toBeNull();
});
