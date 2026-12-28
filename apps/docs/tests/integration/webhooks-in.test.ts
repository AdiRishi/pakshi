import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("keeps one delivered parcel when the courier repeats a notice", async () => {
  const desk = await local.visitor();
  const { id } = await desk.run(() =>
    site.system.data.parcels.create({ tracking: "A12", delivered: false }),
  );
  await local.webhook("delivered", { tracking: "A12" }, { id: "notice1" });
  await local.webhook("delivered", { tracking: "A12" }, { id: "notice1" });
  expect(await desk.run(() => site.system.data.parcels.all())).toMatchObject([
    { id, tracking: "A12", delivered: true },
  ]);
});
