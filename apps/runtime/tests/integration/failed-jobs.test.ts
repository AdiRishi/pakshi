import { expect, it } from "vitest";

import {
  advanceTo,
  handlersSeen,
  openAsColleague,
  openAsOwner,
  openSite,
  settle,
  siteOf,
} from "../support/studio.ts";
import { startWorkflow, withWorkflow } from "../support/workflow.ts";

it("lets staff try again what Pakshi has given up, or dismiss it", async () => {
  await openSite(siteOf(withWorkflow("broken")));
  const owner = await openAsOwner();
  await startWorkflow("broken");
  await settle();
  const problem = async () =>
    (await owner.call("attention.list", {})).find(({ section }) => section === "problem");
  expect((await problem())?.failedJob).toBeUndefined();
  await advanceTo(Date.now() + 7 * 3_600_000);
  const failed = await problem();
  expect(failed?.title).toContain("broken");
  const id = failed?.failedJob ?? "";

  const editor = await openAsColleague(owner, "Edda", "editor");
  await expect(editor.call("jobs.run_again", { id })).rejects.toMatchObject({ code: "not_found" });
  const before = await handlersSeen();
  await owner.call("jobs.run_again", { id });
  await settle();
  expect(await handlersSeen()).toEqual([...before, "workflow:broken"]);

  await advanceTo(Date.now() + 14 * 3_600_000);
  await owner.call("jobs.dismiss", { id });
  expect(await problem()).toBeUndefined();
});
