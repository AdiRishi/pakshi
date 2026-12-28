import { expect, it, vi } from "vitest";

import { bringAbout } from "../../src/handlers/bring-about";
import { saveSecret } from "../../src/pages/settings";
import { keepCurrent, planPreview, publishPreview } from "../../src/pages/site";
import { findAnything } from "../../src/pages/sites";
import type { Asked } from "../../src/people/people";
import { bringBack, deleteProject, takeOffline } from "../../src/projects/wanted";
import { before, invite, type Invited, local, openInstallation } from "../cloud";
import { draw } from "../draw";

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
  expect(paused.text).not.toMatch(/online again|took this site offline/u);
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

const showBuild = async ({ ask, params, upload }: Invited, page: "one" | "two" | "shop") => {
  const payload = { build: await upload(page) };
  return ask((cloud) => cloud.project.preview({ params, payload }));
};

it("names the secrets that a reviewed build needs before anybody publishes it", async () => {
  const oak = await invite("oak");
  const { id, build } = await showBuild(oak, "shop");
  const selection = { name: oak.params.project, id };
  const plan = await oak.visitor.run(() => planPreview(selection));
  expect(plan).toMatchObject({
    missing: [
      { name: "WEATHER_KEY", reader: "site", company: null },
      { name: "STRIPE_ACCOUNT", company: "Stripe" },
      { name: "STRIPE_SECRET_KEY", company: "Stripe" },
    ],
  });
  const secrets = [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }] as const;
  await oak.visitor.run(() => publishPreview({ ...selection, replaces: null, secrets }));
  await local.advance("0 minutes");
  expect(await oak.status()).toMatchObject({ live: { build }, refused: null });
});

it("keeps production apart from a refused build, and forgets that build when asked to", async () => {
  const elm = await invite("elm");
  await elm.deploy("one");
  const build = await elm.deploy("shop");
  const address = `/sites/${elm.params.project}`;
  const { text } = await draw(elm.visitor, `${address}/releases`);
  expect(text).toMatch(/elm-site Online .*Latest attempt .*Visitors still get release 1/u);

  expect((await draw(elm.visitor, address)).text).toContain("Refused");
  const name = elm.params.project;
  expect(await elm.visitor.run(() => keepCurrent({ name, build }))).toMatchObject({ ok: true });
  const secrets = [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }] as const;
  await elm.visitor.run(() => saveSecret({ name, secrets }));
  await local.advance("0 minutes");
  expect(await elm.page()).toBe("one");
  expect((await draw(elm.visitor, address)).text).not.toContain("Refused");
});

it("finds the sites of somebody's own teams, and people only for an administrator", async () => {
  const [ash, yew] = [await invite("ash"), await invite("yew")];
  const found = ({ visitor }: Pick<Invited, "visitor">) =>
    visitor.run(() => findAnything({ search: "yew" }));
  expect(await found(ash)).toEqual({ sites: [], people: [] });
  expect(await found(yew)).toMatchObject({ sites: [{ name: "yew-site" }], people: [] });
  const { visitor: ada } = await openInstallation();
  expect(await found({ visitor: ada })).toMatchObject({
    sites: [{ name: "yew-site", team: "Team of yew" }],
    people: [{ email: "yew@example.com" }],
  });
});

it("gives a site its own menu, and somebody without that site only the menu of everything", async () => {
  const [bay, rue] = [await invite("bay"), await invite("rue")];
  const own = await draw(bay.visitor, "/sites/bay-site/domains");
  expect(own.menu).toMatch(/All sites .*Overview .*Releases .*Domains .*Secrets/u);
  const other = await draw(rue.visitor, "/sites/bay-site/domains");
  expect(other.text).toContain("This page isn&#x27;t here");
  expect(other.menu).toContain("Sites");
  expect(other.menu).not.toContain("Domains");
});

it.each([
  {
    how: "pausing",
    says: "Deployments are being paused",
    act: (site: Asked) => takeOffline(site, ""),
  },
  { how: "allowing", says: "A change is on its way", act: bringBack },
  { how: "deleting", says: "The site is being deleted", act: deleteProject },
])(
  "doesn't announce a release while $how a site that never had one",
  async ({ how, says, act }) => {
    const plum = await invite(`${how}-new`);
    if (how === "allowing") await plum.takeOffline();
    const project = await plum.opened();
    // It is saved, and the run waits. So the page shows what goes on.
    using starting = vi.spyOn(bringAbout, "start");
    starting.mockRejectedValue(new Error("No run starts now."));
    await plum.visitor.run(async () => {
      await act(project);
    });
    const { text } = await draw(plum.visitor, `/sites/${plum.params.project}`);
    expect(text).toContain(says);
    expect(text).not.toMatch(/release is on its way|The site has a build/u);
  },
);
