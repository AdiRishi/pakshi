import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("keeps a corrected delivery status when the courier retries an old notice", async () => {
  const desk = await local.visitor();
  const { id } = await desk.run(() =>
    site.system.data.parcels.create({ tracking: "A12", delivered: false }),
  );
  const notice = () => local.webhook("delivered", { tracking: "A12" }, { id: "notice1" });
  const parcels = () => desk.run(() => site.system.data.parcels.all());
  await notice();
  expect(await parcels()).toMatchObject([{ id, tracking: "A12", delivered: true }]);

  await desk.run(() => site.system.data.parcels.update(id, { delivered: false }));
  await notice();
  expect(await parcels()).toMatchObject([{ id, tracking: "A12", delivered: false }]);
  await local.webhook("delivered", { tracking: "A12" }, { id: "notice2" });
  expect(await parcels()).toMatchObject([{ id, tracking: "A12", delivered: true }]);
});
