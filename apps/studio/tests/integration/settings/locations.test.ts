import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import type { Answer } from "../../../src/api.ts";
import { member, renderStudio, site } from "../studio.tsx";

type Location = Answer<"stock.save_location">;
const warehouse = {
  id: "leeds",
  name: "Leeds warehouse",
  revision: 1,
  active: true,
  pickup: true,
  instructions: null,
  address: {
    name: "Mira",
    phone: "07700 900123",
    line1: "8 Mill Street",
    line2: "Unit 11",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
    country: "GB",
  },
} satisfies Location;

/** Types an address as staff do and saves it. The shop stores it, but the reply is lost. */
async function loseSaveReply() {
  vi.useFakeTimers({ toFake: ["Date"] });
  let stored: Location = warehouse;
  let isLost = false;
  renderStudio("settings/locations/leeds", ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({ ok: site });
      case "stock.locations":
        return Response.json({ ok: [stored] });
      case "stock.save_location": {
        if (input.revision !== stored.revision)
          return Response.json({ refused: { code: "condition", message: "Changed." } });
        stored = { ...input, revision: input.revision + 1 };
        if (isLost) return Response.json({ ok: stored });
        isLost = true;
        // The shop trims the unit and writes the postcode as the post does.
        stored = {
          ...warehouse,
          revision: 2,
          address: { ...warehouse.address, line2: "Unit 13", postcode: "LS6 1AH" },
        };
        throw new TypeError("Failed to fetch");
      }
      default:
        return Response.json({ ok: [] });
    }
  });
  onTestFinished(() => void vi.useRealTimers());

  const unit = await screen.findByDisplayValue("Unit 11", {}, { timeout: 4000 });
  fireEvent.input(unit, { target: { value: " Unit 13 " } });
  fireEvent.input(screen.getByDisplayValue("LS1 1AA"), { target: { value: "gb-ls61ah" } });
  save();
  await screen.findByText(/Check your connection/u);
  return { unit, stored: () => stored };
}

const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

function reconnect() {
  vi.setSystemTime(Date.now() + 60_000);
  fireEvent(window, new Event("offline"));
  fireEvent(window, new Event("online"));
}

it("shows the stored address without a conflict when staff reconnect after a lost reply", async () => {
  const { stored } = await loseSaveReply();
  reconnect();
  await screen.findByDisplayValue("LS6 1AH");
  screen.getByDisplayValue("Unit 13");
  expect(screen.queryByRole("button", { name: "Use saved value" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(stored().revision).toBe(2);
});

it("keeps a unit typed after the lost reply when staff reconnect", async () => {
  const { unit, stored } = await loseSaveReply();
  fireEvent.input(unit, { target: { value: "Unit 14" } });
  reconnect();
  await screen.findByRole("button", { name: "Use saved value" });
  expect(unit).toHaveProperty("value", "Unit 14");
  save();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(stored()).toMatchObject({ revision: 3, address: { name: "Mira", line2: "Unit 14" } });
});
