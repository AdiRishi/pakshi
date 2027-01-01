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

/** How the shop writes what staff type below. */
const saved: Location = {
  ...warehouse,
  revision: 2,
  address: { ...warehouse.address, line2: "Unit 13", postcode: "LS6 1AH" },
};

/** Types an address as staff do and saves it. The reply is lost, or else the request never arrives. */
async function loseSaveReply({ arrives = true } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  let stored: Location = warehouse;
  let lostKey: string | undefined;
  let isInterrupted = false;
  renderStudio("settings/locations/leeds", ({ call, input }) => {
    switch (call) {
      case "staff.me":
        return Response.json({ ok: { ...member, permissions: ["settings.edit"] } });
      case "studio.open":
        return Response.json({ ok: site });
      case "stock.locations":
        return Response.json({ ok: [stored] });
      case "stock.save_location": {
        // The shop knows each save by its key before it compares the revision.
        if (input.once === lostKey && lostKey !== undefined) {
          if (input.revision === 1) return Response.json({ ok: saved });
          return Response.json({
            refused: { code: "condition", message: "Saved before.", earlier: "saved" },
          });
        }
        if (input.revision !== stored.revision)
          return Response.json({
            refused: { code: "condition", message: "Changed." },
          });
        if (isInterrupted) {
          const { once: _, ...location } = input;
          stored = { ...location, revision: input.revision + 1 };
          return Response.json({ ok: stored });
        }
        isInterrupted = true;
        if (!arrives) throw new TypeError("Failed to fetch");
        lostKey = input.once;
        // The shop trims the unit and writes the postcode as the post does.
        stored = saved;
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
  const colleagueSaves = (change: Partial<Location>) => {
    stored = { ...stored, ...change, revision: stored.revision + 1 };
  };
  return { unit, stored: () => stored, colleagueSaves };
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

it("shows what a colleague saved after the lost reply, and overwrites nothing", async () => {
  const { stored, colleagueSaves } = await loseSaveReply();
  colleagueSaves({ name: "Leeds mill" });
  reconnect();
  await screen.findByDisplayValue("Leeds mill");
  await screen.findByDisplayValue("LS6 1AH");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(screen.queryByRole("button", { name: "Use saved value" })).toBeNull();
  expect(stored()).toMatchObject({ revision: 3, name: "Leeds mill" });
});

it("keeps both edits when a save never arrived and a colleague saved something else", async () => {
  const { unit, stored, colleagueSaves } = await loseSaveReply({ arrives: false });
  colleagueSaves({ name: "Leeds mill" });
  reconnect();
  await screen.findByDisplayValue("Leeds mill");
  expect(unit).toHaveProperty("value", " Unit 13 ");
  expect(stored()).toMatchObject({ revision: 2, address: { line2: "Unit 11" } });
  save();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(stored()).toMatchObject({
    revision: 3,
    name: "Leeds mill",
    address: { line2: expect.stringContaining("Unit 13") },
  });
});
