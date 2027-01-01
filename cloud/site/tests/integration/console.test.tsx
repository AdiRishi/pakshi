import type { LeftBehind } from "@repo/definition";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { saveSecret } from "../../src/pages/settings";
import { keepCurrent, planPreview, publishPreview } from "../../src/pages/site";
import { findAnything } from "../../src/pages/sites";
import type { Asked } from "../../src/people/people";
import { bringBack, deleteProject, takeOffline } from "../../src/projects/wanted";
import { Provider } from "../../src/screens/frame/provider";
import { SavedDataNotice, type Plan } from "../../src/screens/site/saved-data-notice";
import {
  before,
  intercept,
  invite,
  type Invited,
  local,
  loseStart,
  openInstallation,
  showBuild,
} from "../cloud";
import { draw, textIn } from "../draw";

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
  expect(paused.text).toContain("The menu isn't ready");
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
  const commit = (await elm.status()).refused?.commit ?? null;
  expect(await elm.visitor.run(() => keepCurrent({ name, build, commit }))).toMatchObject({
    ok: true,
  });
  const secrets = [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }] as const;
  await elm.visitor.run(() => saveSecret({ name, secrets }));
  await local.advance("0 minutes");
  expect(await elm.page()).toBe("one");
  expect((await draw(elm.visitor, address)).text).not.toContain("Refused");
});

it("finds the sites of somebody's own organizations, and people only for an administrator", async () => {
  const [ash, yew] = [await invite("ash"), await invite("yew")];
  const found = ({ visitor }: Pick<Invited, "visitor">) =>
    visitor.run(() => findAnything({ search: "yew" }));
  expect(await found(ash)).toEqual({ sites: [], people: [] });
  expect(await found(yew)).toMatchObject({ sites: [{ name: "yew-site" }], people: [] });
  const { visitor: ada } = await openInstallation();
  expect(await found({ visitor: ada })).toMatchObject({
    sites: [],
    people: [{ email: "yew@example.com" }],
  });
});

it("gives a site its own menu, and somebody without that site only the menu of everything", async () => {
  const [bay, rue] = [await invite("bay"), await invite("rue")];
  const own = await draw(bay.visitor, "/sites/bay-site/domains");
  expect(Object.fromEntries(own.links)).toMatchObject({
    "All sites": "/sites",
    Overview: "/sites/bay-site",
    Releases: "/sites/bay-site/releases",
    Domains: "/sites/bay-site/domains",
    Secrets: "/sites/bay-site/secrets",
  });
  const other = await draw(rue.visitor, "/sites/bay-site/domains");
  expect(other.text).toContain("This page isn't here");
  expect(other.links.get("Sites")).toBe("/sites");
  expect(other.menu).not.toContain("Domains");
  expect([...other.links.values()].some((href) => href.includes("bay-site"))).toBe(false);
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
    loseStart();
    await plum.visitor.run(async () => {
      await act(project);
    });
    const { text } = await draw(plum.visitor, `/sites/${plum.params.project}`);
    expect(text).toContain(says);
    expect(text).not.toMatch(/release is on its way|The site has a build/u);
  },
);

it("offers every open review of a site before its launch, and says what came online after one", async () => {
  const site = await invite("preview-board");
  const { visitor, params } = site;
  const first = await showBuild(site, "one");
  const second = await showBuild(site, "two");
  const before = await draw(visitor, `/sites/${params.project}`);
  expect(before.text).toContain("Not online yet");
  const review = (page: typeof before, preview: typeof first) => {
    const row = page.rows.find(({ links }) => links.includes(preview.address));
    expect.assert(row);
    expect(row.text).toContain(`Build ${preview.build.slice(0, 8)}`);
    return row;
  };
  const publish = "Publish this build";
  expect(before.buttons.filter((button) => button === publish)).toHaveLength(2);
  for (const preview of [first, second]) expect(review(before, preview).buttons).toContain(publish);

  await visitor.run(() => publishPreview({ name: params.project, id: first.id, replaces: null }));
  await local.advance("0 minutes");
  const after = await draw(visitor, `/sites/${params.project}`);
  expect(after.buttons.filter((button) => button === publish)).toHaveLength(1);
  const live = review(after, first);
  expect(live.text).toContain("Online now");
  expect(live.buttons).not.toContain(publish);
  const waiting = review(after, second);
  expect(waiting.text).toContain("put release 1 online after this preview was made");
  expect(waiting.buttons).toContain(publish);
});

const warning = (plan: Plan, language: "en" | "fr") =>
  textIn(
    renderToStaticMarkup(
      <Provider language={language}>
        <SavedDataNotice plan={plan} />
      </Provider>,
    ),
  );

it("warns that edits can overwrite nested fields before all supported releases expire", async () => {
  const shop = await invite("old-prices");
  await shop.deploy("one");
  const { params, visitor } = shop;
  const { id } = await showBuild(shop, "two");
  const report = {
    keptUntil: Date.parse("2031-02-14T23:59:00Z"),
    values: [{ place: "products.variants.price", entries: 2, isInside: true }],
    remarks: [],
  } satisfies LeftBehind;
  intercept(({ url }) => (url.endsWith("/deploy/left-behind") ? Response.json(report) : undefined));
  const plan = await visitor.run(() => planPreview({ name: params.project, id }));
  if ("problem" in plan) throw new Error(plan.problem);
  const english = warning(plan, "en");
  expect(english).toMatch(/products\.variants\.price in 2 entries/u);
  expect(english).toMatch(/30-day.+(?:14 Feb|Feb 14)/u);
  expect(english).toMatch(/permanently deletes.+no supported release needs/u);
  expect(english).toMatch(/list or rich text.+sooner.+does not undo edits/u);
  const french = warning(plan, "fr");
  expect(french).toMatch(/products\.variants\.price dans 2 entrées/u);
  expect(french).toMatch(/30 jours.+14 févr/u);
  expect(french).toMatch(/supprime définitivement.+aucune version prise en charge/u);
  expect(french).toMatch(/liste ou un texte enrichi.+plus tôt.+n'annule pas/u);
  expect(await shop.page()).toBe("one");
});

it("distinguishes an unavailable saved data report from a release with nothing to remove", async () => {
  const shop = await invite("old-runtime");
  await shop.deploy("one");
  const { id } = await showBuild(shop, "two");
  const plan = async () => {
    const review = await shop.visitor.run(() => planPreview({ name: shop.params.project, id }));
    if ("problem" in review) throw new Error(review.problem);
    return warning(review, "en");
  };
  const recover = intercept(({ url }) =>
    url.endsWith("/deploy/left-behind") ? new Response(null, { status: 404 }) : undefined,
  );
  expect(await plan()).toMatch(/Nobody can say.+saved values/u);
  recover();
  expect(await plan()).not.toMatch(/Nobody can say|permanently deletes/u);
});

it("keeps a newer revision waiting for its secret when a reviewer discards the earlier one", async () => {
  const shop = await invite("two-revisions");
  const { ask, params, visitor } = shop;
  const name = params.project;
  const build = await shop.deploy("shop");
  const { refused } = await shop.status();
  if (!refused) throw new Error("Expected a deployment waiting for WEATHER_KEY.");
  const next = shop.saved(build, "c".repeat(40));
  await ask((cloud) => cloud.project.deploy({ params, payload: next }));
  await local.advance("0 minutes");
  expect(
    await visitor.run(() => keepCurrent({ name, build, commit: refused.commit })),
  ).toMatchObject({ ok: false });
  const secrets = [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }] as const;
  await visitor.run(() => saveSecret({ name, secrets }));
  await local.advance("0 minutes");
  expect((await shop.status()).live).toMatchObject({ release: 1, ...next });
});
