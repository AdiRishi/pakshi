import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

it("warns that removing the current VAT rate will restore the previous rate", async () => {
  const vat = (id: string | null, from: string | null, percent: number) => ({
    id,
    from,
    parts: [{ name: "VAT", percent }],
    cheaper: null,
  });
  const kind = {
    kind: null,
    title: "Most goods",
    now: vat("july", "2026-07-01", 14),
    later: [],
    earlier: [vat("january", "2026-01-01", 12)],
    pakshis: vat(null, null, 15),
    products: 0,
  };
  const place = { country: "MU", region: "", name: "Mauritius", taxName: "VAT", sources: [] };
  const answer: Answer<"taxes.places"> = {
    issuer: "filao",
    withoutTax: [],
    places: [{ ...place, kinds: [kind] }],
  };
  renderStudio("settings/tax/MU/rate", ({ call }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({
          ok: {
            ...site,
            timeZone: "Indian/Mauritius",
            invoices: true,
            shop: { currency: "MUR", deliverTo: ["MU"], hasCouriers: false },
          } satisfies Answer<"studio.open">,
        });
      case "taxes.places":
        return Response.json({ ok: answer });
      default:
        return Response.json({ ok: [] });
    }
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Take away: VAT 14%" }, { timeout: 4000 }),
  );
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toMatch(/rate before/u);
  expect(dialog.textContent).not.toContain("Pakshi");
});
