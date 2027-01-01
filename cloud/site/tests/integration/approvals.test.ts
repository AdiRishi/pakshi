import { Refused } from "@repo/cloud-contract";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { saveSecret } from "../../src/pages/settings";
import { goBack, publishPreview, readReleases, stopPreview } from "../../src/pages/site";
import { deploy, rollBack } from "../../src/projects/wanted";
import {
  before,
  invite,
  type Invited,
  join,
  local,
  readSecrets,
  showBuild,
  startTrial,
} from "../cloud";

const given = (value: string) => [{ name: "WEATHER_KEY", value, reader: "site" }] as const;

const review = (site: Invited, page: "one" | "two" | "shop") =>
  showBuild(site, page, "a".repeat(40));

const liveSecrets = ({ params }: Invited) =>
  readSecrets(`https://${params.project}.sites.example/`);

/** Whether production has a value for the secret already. */
const hasSecret = async ({ ask, params }: Invited) =>
  (await ask((cloud) => cloud.secrets.list({ params }))).site.includes("WEATHER_KEY");

it("leaves the production secret alone when a colleague has published since the review", async () => {
  const tea = await invite("stale-value");
  const colleague = await join(tea, "colleague@example.com", "member", [
    "releases.publish",
    "secrets.set",
  ]);
  const { id } = await review(tea, "shop");
  const asked = { name: tea.params.project, id, replaces: null };
  const first = await colleague.visitor.run(() =>
    publishPreview({ ...asked, secrets: given("right") }),
  );
  expect(first).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  const late = await tea.visitor.run(() => publishPreview({ ...asked, secrets: given("wrong") }));
  expect(late).toMatchObject({ ok: false, message: expect.stringContaining("Release 1") });
  expect(await liveSecrets(tea)).toEqual({ WEATHER_KEY: "right" });
});

it("saves only the value of the approval that wins when two arrive together", async () => {
  const tea = await invite("two-values");
  const colleague = await join(tea, "second@example.com", "member", [
    "releases.publish",
    "secrets.set",
  ]);
  const { id } = await review(tea, "shop");
  const asked = { name: tea.params.project, id, replaces: null };
  const [mine, theirs] = await Promise.all([
    tea.visitor.run(() => publishPreview({ ...asked, secrets: given("mine") })),
    colleague.visitor.run(() => publishPreview({ ...asked, secrets: given("theirs") })),
  ]);
  expect(mine.ok).not.toBe(theirs.ok);
  await local.advance("0 minutes");
  expect(await liveSecrets(tea)).toEqual({ WEATHER_KEY: mine.ok ? "mine" : "theirs" });
});

it("keeps a value that somebody saved during the review, and then publishes with it", async () => {
  const tea = await invite("saved-meanwhile");
  const { id } = await review(tea, "shop");
  const name = tea.params.project;
  await tea.visitor.run(() => saveSecret({ name, secrets: given("theirs") }));
  const publish = (secrets?: ReturnType<typeof given>) =>
    tea.visitor.run(() => publishPreview({ name, id, replaces: null, secrets: secrets ?? [] }));
  expect(await publish(given("mine"))).toMatchObject({
    ok: false,
    message: expect.stringContaining("WEATHER_KEY"),
  });
  expect(await tea.page()).toBeNull();
  expect(await publish()).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await liveSecrets(tea)).toEqual({ WEATHER_KEY: "theirs" });
});

it("saves nothing for a preview that has ended", async () => {
  const tea = await invite("ended-review");
  const { id } = await review(tea, "shop");
  const name = tea.params.project;
  await tea.visitor.run(() => stopPreview({ name, id }));
  const late = await tea.visitor.run(() =>
    publishPreview({ name, id, replaces: null, secrets: given("late") }),
  );
  expect(late).toMatchObject({ ok: false });
  expect(await hasSecret(tea)).toBe(false);
});

it("saves nothing when production would run on another version of Pakshi", async () => {
  const tea = await invite("other-version");
  await tea.deploy("one");
  const { id } = await review(tea, "shop");
  await startTrial(tea, "7.0.0-approval");
  const late = await tea.visitor.run(() =>
    publishPreview({ name: tea.params.project, id, replaces: 1, secrets: given("late") }),
  );
  expect(late).toMatchObject({ ok: false, message: expect.stringMatching(/preview/iu) });
  expect(await hasSecret(tea)).toBe(false);
});

it("publishes the reviewed build, and not an earlier one that waited for the same secret", async () => {
  const fir = await invite("fir");
  await fir.deploy("weather");
  expect((await fir.status()).refused?.reason).toContain("WEATHER_KEY");
  const { id } = await review(fir, "shop");
  const name = fir.params.project;
  const published = await fir.visitor.run(() =>
    publishPreview({ name, id, replaces: null, secrets: given("sunny") }),
  );
  expect(published).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await fir.page()).toBe("shop");
  const { items } = await fir.visitor.run(() => readReleases({ name }));
  expect(items).toMatchObject([{ number: 1, commit: "a".repeat(40) }]);
});

it("rolls back only while the release that somebody reviewed is still live", async () => {
  const tea = await invite("stale-rollback");
  const name = tea.params.project;
  await tea.deploy("one");
  await tea.deploy("two");
  const project = await tea.opened();
  const hotfix = tea.saved(await tea.upload("one"), "b".repeat(40));
  await local.advance("2 minutes");
  await tea.visitor.run(() => deploy(project, hotfix));
  await local.advance("0 minutes");
  const goBackFrom = (replaces: number) =>
    tea.visitor.run(() => goBack({ name, release: 2, replaces }));
  expect(await goBackFrom(2)).toMatchObject({
    ok: false,
    message: expect.stringContaining("Release 3"),
  });
  expect((await tea.status()).live).toMatchObject({ release: 3 });
  expect(await goBackFrom(3)).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("two");
});

it("doesn't cancel a colleague's deployment with a rollback", async () => {
  const tea = await invite("busy-rollback");
  await tea.deploy("one");
  await tea.deploy("two");
  await local.advance("2 minutes");
  const project = await tea.opened();
  let failure: unknown;
  before("/deploy/prepare", async () => {
    try {
      await rollBack(project, 1, { replaces: 2 });
    } catch (error) {
      failure = error;
    }
  });
  await tea.deploy("one");
  expect(failure).toBeInstanceOf(Refused);
  expect((await tea.status()).live).toMatchObject({ release: 3 });
});

it("doesn't replace a release that comes while the rollback is being saved", async () => {
  const tea = await invite("late-rollback");
  await tea.deploy("one");
  await tea.deploy("two");
  await local.advance("2 minutes");
  const project = await tea.opened();
  const hotfix = tea.saved(await tea.upload("mail"), "c".repeat(40));
  const list = env.ENGINE.listBuilds;
  using checking = vi.spyOn(env.ENGINE, "listBuilds");
  checking.mockImplementationOnce(async (who) => {
    const builds = await list(who);
    await deploy(project, hotfix);
    return builds;
  });
  const answer = await tea.visitor.run(() =>
    goBack({ name: tea.params.project, release: 1, replaces: 2 }),
  );
  expect(answer).toMatchObject({ ok: false });
  await local.advance("0 minutes");
  expect((await tea.status()).live).toMatchObject({ release: 3, build: hotfix.build });
  expect(await tea.page()).toBe("mail");
});

it("doesn't say that no release can come back when the stored builds can't be listed", async () => {
  const tea = await invite("unlisted");
  await tea.deploy("one");
  await tea.deploy("two");
  const back = () =>
    tea.visitor.run(() => goBack({ name: tea.params.project, release: 1, replaces: 2 }));
  using listing = vi.spyOn(env.ENGINE, "listBuilds");
  listing.mockResolvedValueOnce({ status: "later", reason: "Cloudflare didn't answer." });
  const answer = await back();
  expect(answer).toMatchObject({ ok: false, message: expect.stringContaining("Try again") });
  const canComeBack = async () =>
    (
      await tea.visitor.run(() => readReleases({ name: tea.params.project, cursor: null }))
    ).items.map((release) => release.canComeBack);
  listing.mockResolvedValueOnce({ status: "later", reason: "Cloudflare didn't answer." });
  expect(await canComeBack()).toEqual([false, null]);
  expect(await canComeBack()).toEqual([false, true]);
  expect(await back()).toMatchObject({ ok: true });
});
