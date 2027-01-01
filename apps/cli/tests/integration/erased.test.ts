import * as NodeServices from "@effect/platform-node/NodeServices";
import { checkRestoreSource, Cloudflare, Credentials } from "@repo/deploy";
import { accountId, fakeAccount } from "@repo/testing/cloudflare";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { readRestoreSource } from "../../src/restore-source.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const backup = {
  account: "cloud.example",
  site: "tea",
  source: "original",
  staffRevision: null,
  accessRevision: null,
  blockRevision: null,
  hasPeople: true,
  files: 0,
  missing: [],
};

async function computer(
  onTestFinished: OnFinish,
  read: () => Effect.Success<ReturnType<typeof readRestoreSource>>,
) {
  const folder = await openFolder(onTestFinished);
  await folder.write(
    "pakshi/login.json",
    JSON.stringify({ site: "https://cloud.example", token: "test" }),
  );
  const account = fakeAccount();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
    if (hostname === "cloud.example" && pathname.endsWith("/backup/erasures"))
      return Response.json({ url: "https://tea.example", headers: {} });
    if (hostname === "tea.example" && pathname === "/deploy/backup/erased")
      return Response.json(read());
    return account.fetch(input, init);
  };
  const services = Cloudflare.layer.pipe(
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(NodeServices.layer),
    Layer.provide(
      Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(account.token)) }),
    ),
  );
  return <A, E>(work: Effect.Effect<A, E, Layer.Success<typeof services>>) =>
    Effect.runPromise(
      work.pipe(
        Effect.provide(services),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ XDG_CONFIG_HOME: folder.path }),
        ),
      ),
    );
}

const earlierSource = {
  source: "original",
  staffRevision: null,
  accessRevision: null,
  accounts: [],
  files: [],
};
const empty = { ...earlierSource, blockRevision: null };

it("refuses to move people when the original Runtime cannot report account blocks", async ({
  onTestFinished,
}) => {
  const run = await computer(onTestFinished, () => earlierSource);
  await expect(run(checkRestoreSource(backup, readRestoreSource))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
});

it("requires access to the original site when restoring people but skips it for an empty backup", async ({
  onTestFinished,
}) => {
  const run = await computer(onTestFinished, () => empty);
  const gone = { ...backup, account: accountId };
  await expect(run(checkRestoreSource(gone, readRestoreSource))).rejects.toMatchObject({
    _tag: "RestoreRefused",
  });
  const { recheck } = await run(
    checkRestoreSource({ ...gone, source: null, hasPeople: false }, readRestoreSource),
  );
  await run(recheck);
});

it.for([
  { problem: "an unidentified backup", archived: null, current: null },
  { problem: "a missing site identity", archived: "original", current: null },
  { problem: "a replacement site", archived: "original", current: "replacement" },
])("refuses $problem even without erasures", async ({ archived, current }, { onTestFinished }) => {
  const run = await computer(onTestFinished, () => ({ ...empty, source: current }));
  await expect(
    run(checkRestoreSource({ ...backup, source: archived }, readRestoreSource)),
  ).rejects.toMatchObject({ _tag: "RestoreRefused" });
});

it("stops launch if another site takes the original address during the move", async ({
  onTestFinished,
}) => {
  let source = "original";
  const run = await computer(onTestFinished, () => ({ ...empty, source }));
  const { recheck } = await run(checkRestoreSource(backup, readRestoreSource));
  source = "replacement";
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});

it("checks file erasures even when every upload was missing at backup time", async ({
  onTestFinished,
}) => {
  const run = await computer(onTestFinished, () => ({ ...earlierSource, files: ["files/lost"] }));
  const night = { ...backup, hasPeople: false, missing: ["files/lost"] };
  const { erased } = await run(checkRestoreSource(night, readRestoreSource));
  expect(erased.files).toEqual(["files/lost"]);
});

it("accepts a verified empty list but stops if an account was erased during the move", async ({
  onTestFinished,
}) => {
  const accounts: string[] = [];
  const run = await computer(onTestFinished, () => ({ ...empty, accounts }));
  const { recheck } = await run(checkRestoreSource(backup, readRestoreSource));
  await run(recheck);
  accounts.push("guest");
  await expect(run(recheck)).rejects.toMatchObject({ _tag: "RestoreRefused" });
});
