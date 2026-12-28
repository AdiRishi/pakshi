import { expect, it } from "vitest";

import { takeOffline } from "../src/projects/wanted";
import { before, invite, local } from "./cloud";
import { draw } from "./draw";

it("pauses deployments of a site that visitors never had, without saying that it was online", async () => {
  const fig = await invite("fig");
  const address = `/sites/${fig.params.project}`;
  const settings = await draw(fig.visitor, `${address}/settings`);
  expect(settings.text).toContain("Pause deployments");
  expect(settings.text).not.toContain("Take the site offline");
  const project = await fig.opened();
  before("/deploy/prepare", () => takeOffline(project, "The menu isn't ready"));
  await fig.deploy("one");

  const paused = await draw(fig.visitor, address);
  expect(paused.text).toContain("Allow deployments");
  expect(paused.text).toContain("The menu isn&#x27;t ready");
  expect(paused.text).not.toMatch(/online again|taken this site offline/u);
  await expect(fig.deploy("one")).rejects.toThrow("Deployments of fig-site are paused");

  await fig.bringBack();
  await local.advance("0 minutes");
  expect(await fig.page()).toBeNull();
  expect((await draw(fig.visitor, address)).text).toContain("Not online yet");
  await fig.deploy("one");
  expect(await fig.page()).toBe("one");
  await fig.takeOffline();
  expect((await draw(fig.visitor, address)).text).toContain("Put it online again");
});
