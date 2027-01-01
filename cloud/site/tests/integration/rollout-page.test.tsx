import { siteFormat } from "@repo/definition";
import { beforeEach, expect, it } from "vitest";

import { chooseLanguage, openDoor } from "../../src/pages/frame";
import { giveVersion, tryVersion } from "../../src/pages/installation";
import { chooseAdministrator } from "../../src/pages/people";
import { forgetSecret, saveSecret } from "../../src/pages/settings";
import { runtimeDiffers } from "../../src/projects/trouble";
import { site } from "../../src/site";
import { intercept, invite, local, openInstallation, openRuntime, publish } from "../cloud";
import { draw } from "../draw";

const { visitor: ada, resetRollout } = await openInstallation();
const kai = await local.visitor({ email: "kai@pakshi-installation.example" });
await kai.run(() => openDoor());
const { accountId } = kai;
expect.assert(accountId);
await ada.run(() => chooseAdministrator({ id: accountId, isOne: true }));

beforeEach(resetRollout);

const page = async () => (await draw(ada, "/installation")).text;

it("keeps asking for attention when one of five sites goes back to its old Runtime", async () => {
  const library = await invite("library");
  const museum = await invite("museum");
  const others = [await invite("opera"), await invite("radiohall"), await invite("theatre")];
  for (const project of [library, museum, ...others]) await project.deploy("one");
  await local.advance("1 minute");
  const before = await page();
  expect(before).toContain("No action needed");
  expect(before).toMatch(/Updated library-site, museum-site, .+ 5 sites/u);

  const target = "2.2.0-mixed";
  await publish(library, target);
  await local.advance("1 minute");
  const { id } = await openRuntime(library, target);
  await ada.run(() => tryVersion({ id, site: library.params.project }));
  await local.advance("1 minute");
  await ada.run(() => giveVersion({ id }));
  const during = await page();
  expect(during).toContain("Updates in progress");
  expect(during).toMatch(/Waiting museum-site, .+ 4 sites Updated library-site 1 site/u);

  const reason = "Two exhibitions have the same booking code.";
  const repair = intercept(({ url }) =>
    url.includes("museum-site--studio.") && url.endsWith("/deploy/activate")
      ? Response.json({ refused: reason }, { status: 422 })
      : undefined,
  );
  await local.advance("3 minutes");
  const after = await page();
  expect(after).not.toContain("No action needed");
  expect(after).toContain("1 item needs attention");
  expect(after).toContain(`1 site couldn't be updated to ${target}`);
  const working = (await museum.record())?.liveRuntime;
  expect(after).toMatch(/Reverted 1 site museum-site/u);
  expect(after).toContain(`Current version ${working}, target ${target}`);
  expect(after).toContain(reason);
  expect(after).toMatch(/Updated library-site, opera-site, .+ 4 sites/u);

  repair();
  await publish(library, "2.2.1-repaired");
  await local.advance("1 minute");
  const repaired = await openRuntime(library, "2.2.1-repaired");
  await ada.run(() => giveVersion({ id: repaired.id }));
  await local.advance("4 minutes");
  expect(await page()).toContain("No action needed");
});

it("says in French which site is too old for the version that all sites get", async () => {
  const garden = await invite("garden");
  await garden.deploy("one");
  const target = "3.0.0-format";
  await publish(garden, target, { oldest: siteFormat + 1, newest: siteFormat + 1 });
  await local.advance("1 minute");
  const { id } = await openRuntime(garden, target);
  await ada.run(() => giveVersion({ id }));
  await local.advance("2 minutes");
  await ada.run(() => chooseLanguage({ language: "fr" }));
  const text = await page();
  expect(text).not.toContain("Rien à faire");
  expect(text).toMatch(/Mise à jour impossible \d sites? .*garden-site/u);
  expect(text).toContain(`version visée ${target}`);
  expect(text).toContain((await garden.record())?.skippedRuntimeWhy);

  // Going back leaves the skip on record, but the site has the version that all get.
  const first = await openRuntime(garden, (await garden.record())?.liveRuntime ?? "");
  await ada.run(() => giveVersion({ id: first.id }));
  await local.advance("4 minutes");
  expect(await page()).toContain("Rien à faire");
  await ada.run(() => chooseLanguage({ language: "en" }));
});

it("shows why a trial could not start even when the site kept the default Runtime", async () => {
  const shop = await invite("weather");
  const name = shop.params.project;
  await shop.deploy("one");
  const secrets = [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }] as const;
  await shop.visitor.run(() => saveSecret({ name, secrets }));
  await shop.deploy("shop");
  await shop.visitor.run(() => forgetSecret({ name, secret: "WEATHER_KEY" }));
  await local.advance("1 minute");

  const target = "3.1.0-trial";
  await publish(shop, target);
  await local.advance("1 minute");
  const { id } = await openRuntime(shop, target);
  await ada.run(() => tryVersion({ id, site: name }));
  await local.advance("2 minutes");

  const text = await page();
  expect(text).toContain(`1 site couldn't be updated to ${target}`);
  expect(text).toContain("The site needs WEATHER_KEY");
  expect(text).not.toContain("No action needed");
});

it("asks for attention when a refused build ends a trial", async () => {
  const club = await invite("club");
  await club.deploy("one");
  const build = await club.upload("two");
  const target = "3.2.0-trial";
  await publish(club, target);
  await local.advance("1 minute");
  expect(await page()).toContain("No action needed");
  const problem = "Two members have the same number.";
  let answer = () => new Response("Unavailable", { status: 503 });
  intercept(({ url, headers }) =>
    url.endsWith("/deploy/prepare") && headers.get("Pakshi-Version") === target
      ? answer()
      : undefined,
  );
  const { id } = await openRuntime(club, target);
  await ada.run(() => tryVersion({ id, site: club.params.project }));
  await local.advance("0 minutes");
  answer = () => Response.json({ refused: problem }, { status: 422 });
  await club.want(build);
  await local.advance("0 minutes");
  const text = await page();
  expect(text).toContain(`1 site couldn't be updated to ${target}`);
  expect(text).toMatch(/Skipped 1 site club-site/u);
  expect(text).toContain(problem);
});

it("explains the trouble of a site that has the version already", async () => {
  const market = await invite("market");
  await market.deploy("one");
  await ada.run(() =>
    site.system.data.projects.update(market.projectId, { trouble: runtimeDiffers }),
  );
  const { text } = await draw(ada, "/installation");
  const versions = text.slice(text.indexOf("Pakshi versions Try"));
  expect(versions).toMatch(
    /Needs attention.+Updated 1 stuck \d+ sites? market-site Stuck Current version/u,
  );
  expect(versions).toContain("The Runtime doesn't match the live release. Choose");
  expect(text).not.toContain(runtimeDiffers);
  expect(text).not.toContain("No action needed");
});
