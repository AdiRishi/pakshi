import { expect, it } from "vitest";
import { z } from "zod";

import { saveSecret } from "../src/pages/settings";
import { publishPreview, readReleases, stopPreview } from "../src/pages/site";
import { invite, type Invited, join, local, startTrial } from "./cloud";

const given = (value: string) => [{ name: "WEATHER_KEY", value, reader: "site" }] as const;

const review = async ({ ask, params, upload }: Invited, page: "one" | "two" | "shop") => {
  const payload = { build: await upload(page), commit: "a".repeat(40) };
  return ask((cloud) => cloud.project.preview({ params, payload }));
};

/** What the live site has, as its own code reads it. */
async function liveSecrets({ params }: Invited) {
  const answer = await fetch(`https://${params.project}.sites.example/`);
  return z.object({ secrets: z.record(z.string(), z.string()) }).parse(await answer.json()).secrets;
}

/** Whether production has a value for the secret already. */
const hasSecret = async ({ ask, params }: Invited) =>
  (await ask((cloud) => cloud.secrets.list({ params }))).site.includes("WEATHER_KEY");

it("leaves the production secret alone when a colleague has published since the review", async () => {
  const tea = await invite("stale-value");
  const colleague = await join(tea, "colleague@example.com", "developer");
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
  const colleague = await join(tea, "second@example.com", "developer");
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
  await fir.deploy("shop");
  expect((await fir.status()).refused?.reason).toContain("WEATHER_KEY");
  const { id } = await review(fir, "shop");
  const name = fir.params.project;
  const published = await fir.visitor.run(() =>
    publishPreview({ name, id, replaces: null, secrets: given("sunny") }),
  );
  expect(published).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  const { items } = await fir.visitor.run(() => readReleases({ name }));
  expect(items).toMatchObject([{ number: 1, commit: "a".repeat(40) }]);
});
