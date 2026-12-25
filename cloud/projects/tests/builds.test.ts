import { expect, it } from "vitest";

import { buildOf, openWalks, sha256 } from "./project.ts";

it("asks for the files that it doesn't have in the right size", async () => {
  const walks = await openWalks();
  const { build, missing } = await walks.upload(buildOf("one"));
  const script = sha256("the script of one");
  expect(missing.map(({ hash }) => hash).toSorted()).toEqual([script, sha256("one")].toSorted());
  expect(await walks.upload(buildOf("one"))).toEqual({ build, missing: [] });

  walks.account.objects.set(`projects/walks-id/files/${script}`, new Uint8Array(3));
  expect((await walks.upload(buildOf("one"))).missing.map(({ hash }) => hash)).toEqual([script]);
});

it("signs an address for one content only", async () => {
  const walks = await openWalks();
  const { missing } = await walks.upload(buildOf("one"));
  const offer = missing.find(({ hash }) => hash === sha256("one"));
  const { origin, pathname, searchParams } = new URL(offer?.url ?? "");
  expect(origin + pathname).toBe(
    `https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/try-builds/projects/walks-id/files/${sha256("one")}`,
  );
  // R2 refuses other bytes only if both of these are signed.
  expect(searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;host;x-amz-checksum-sha256");
  expect(offer?.headers).toEqual({
    "x-amz-checksum-sha256": "dpLDrTVAu4A8Ags67mbNiIcSMjTqDG5xQ8Ct1z/0Me0=",
  });
});

it("refuses a build that the platform can't run", async () => {
  const walks = await openWalks();
  const { upload } = walks;
  await expect(
    upload(buildOf("one", {}, { flags: ["nodejs_compat", "unsafe_eval"] })),
  ).rejects.toThrow("doesn't allow the compatibility flag unsafe_eval");
  const { manifest, files } = buildOf("one");
  const modules = manifest.modules.map((module) => ({ ...module, name: "metadata" }));
  await expect(upload({ manifest: { ...manifest, modules }, files })).rejects.toThrow(
    "can't have this name",
  );
  await expect(upload(buildOf("one", { format: 99 }))).rejects.toThrow(
    "earlier version of `pakshi`",
  );
  const [asset] = manifest.assets;
  const assets = Array.from({ length: 1001 }, (_, index) => ({ ...asset!, path: `/${index}.js` }));
  await expect(upload({ manifest: { ...manifest, assets }, files })).rejects.toThrow("1002 files");
  const large = Array.from({ length: 3 }, (_, index) => ({
    ...manifest.modules[0]!,
    name: `${index}.js`,
    size: 9_000_000,
  }));
  await expect(upload({ manifest: { ...manifest, modules: large }, files })).rejects.toThrow(
    "20 MB of code",
  );
});

it("keeps the live build and the last ones for a rollback, and forgets the others", async () => {
  const walks = await openWalks();
  const { build: live } = await walks.upload(buildOf("live"));
  expect(await walks.deploy(buildOf("live"))).toMatchObject({ status: "done" });
  const { build: forgotten } = await walks.upload(buildOf("0"));
  for (let page = 1; page <= 10; page += 1) await walks.upload(buildOf(String(page)));

  walks.wantAgain(forgotten);
  expect(await walks.converge()).toEqual({
    status: "refused",
    reason: expect.stringContaining("no longer has the build"),
  });
  expect(walks.account.objects.has(`projects/walks-id/files/${sha256("0")}`)).toBe(false);
  expect(walks.account.objects.has(`projects/walks-id/files/${sha256("1")}`)).toBe(true);
  expect(walks.account.objects.has(`projects/walks-id/builds/${live}.json`)).toBe(true);
});

it("never deploys a file that isn't what its hash says", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one"));
  walks.account.putObject(`projects/walks-id/files/${sha256("one")}`, Buffer.from("two"));
  expect(await walks.converge()).toEqual({
    status: "refused",
    reason: expect.stringContaining("Deploy the site again"),
  });
  // The right one can take its place.
  expect(await walks.deploy(buildOf("one"))).toMatchObject({ status: "done" });
});
