import { isPreviewName } from "@repo/cloud-edge/names";
import { expect, it } from "vitest";

import { buildOf, type Engine, foundBy, openWalks } from "./project.ts";
import { dieEverywhere } from "./stopping.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

/** The Cloud site keeps one, and its tests are about that. */
const record = { claim: async () => {}, note: async () => {} };
const preview = async (
  { cloud, project, upload }: Walks,
  page: string,
  change?: Parameters<typeof buildOf>[1],
) => foundBy(await cloud.putPreview(project, (await upload(buildOf(page, change))).build, record));
const open = ({ account }: Walks, address: string) =>
  account.fetch(address).then(async (answer) => (answer.ok ? answer.json() : answer.status));
const previewsOf = ({ account }: Walks) =>
  [...account.scripts.keys()].filter((key) => key.startsWith("previews/"));

it("shows a build beside the live site, at one address until it ends", async () => {
  const walks = await openWalks();
  await walks.cloud.setSecret(walks.project, { name: "CRM_KEY", value: "a", reader: "site" });
  await walks.deploy(buildOf("one", { secrets: ["CRM_KEY"] }));

  const { address, problem } = await preview(walks, "two", { secrets: ["CRM_KEY"] });
  expect(problem).toBeNull();
  expect(address).toMatch(/^https:\/\/walks--[0-9a-f]{12}\.sites\.example$/u);
  // Without the project's own secret, nobody can run a handler of the build.
  expect(await open(walks, address)).toMatchObject({ page: "two", secrets: {}, trusted: false });
  expect(await walks.page()).toMatchObject({ page: "one", release: 1 });
  expect(walks.activated()).toBe(1);

  expect(await preview(walks, "three")).toEqual({ status: "done", address, problem: null });
  expect(await open(walks, address)).toMatchObject({ page: "three" });

  await walks.cloud.endPreview(walks.project);
  expect(await open(walks, address)).toBe(404);
  expect((await preview(walks, "four")).address).not.toBe(address);
});

it("says what is wrong with a build, and keeps what is there if it can't start", async () => {
  const walks = await openWalks();
  await expect(preview(walks, "one")).rejects.toThrow("isn't online");
  await walks.deploy(buildOf("one"));
  const search = { articles: ["title"] };
  await expect(preview(walks, "two", { search })).rejects.toThrow("has no search yet");
  const { address } = await preview(walks, "two");
  await expect(preview(walks, "foo()")).rejects.toThrow("foo is not defined");
  expect(await open(walks, address)).toMatchObject({ page: "two" });
  expect((await preview(walks, "broken page")).problem).toContain("can't show its pages");
});

it.each(["offline", "deleted"] as const)(
  "has no preview of a project that is %s",
  async (state) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("one"));
    await preview(walks, "two");
    if (state === "deleted") await walks.wantGone();
    else walks.want({ state, goesAt: null });
    expect(await walks.converge()).toMatchObject({ status: "done" });
    expect(previewsOf(walks)).toEqual([]);
    await expect(preview(walks, "two")).rejects.toThrow("isn't online");
  },
);

it("keeps the build of a preview, so that it can go online", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  await preview(walks, "two");
  for (let index = 0; index < 12; index += 1) await walks.upload(buildOf(`later ${index}`));
  expect(await walks.deploy(buildOf("two"))).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "two" });
});

it("leaves nothing that nobody finds, wherever it stops", async () => {
  const times = await dieEverywhere(async (at) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("one"));
    const { build } = await walks.upload(buildOf("two"));
    const died = await walks.dieAt(at, true, (dying: Engine) =>
      dying.putPreview(walks.project, build, record),
    );
    await walks.forgetTheDead();
    foundBy(await walks.cloud.endPreview(walks.project));
    expect(previewsOf(walks), `stopped at request ${at}`).toEqual([]);
    return died;
  });
  expect(times).toBeGreaterThan(5);
});

it("shows a preview that doesn't answer yet, with what is wrong", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("one"));
  const { build } = await walks.upload(buildOf("two"));
  const { fetch } = walks.account;
  // As in the first minute after another build was there.
  const late = walks.cloudWith((input, init) =>
    isPreviewName(new URL(new Request(input).url).hostname.split(".")[0] ?? "")
      ? Promise.resolve(new Response(null, { status: 404 }))
      : fetch(input, init),
  );
  const { address, problem } = foundBy(await late.putPreview(walks.project, build, record));
  expect(problem).toContain("didn't answer in time");
  expect(await open(walks, address)).toMatchObject({ page: "two" });
});
