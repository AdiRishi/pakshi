import { expect, it } from "vitest";

import { warnAboutAudio } from "../../src/installation/search-warnings";
import { applyAllowances, readAllowances, reviewAllowances } from "../../src/pages/allowances";
import { readDeeds } from "../../src/pages/installation";
import { openSiteUsage } from "../../src/pages/usage";
import { invite, local, named, openInstallation } from "../cloud";
import { draw } from "../draw";

it("only lets an administrator pause audio and warns the affected owner and operator once", async () => {
  const { visitor: admin } = await openInstallation();
  const choir = await invite("choir");
  const other = await invite("glass");
  await choir.deploy("one");
  await other.deploy("one");
  const meter = "audio";
  const read = () => readAllowances({ meter });
  await expect(choir.visitor.run(read)).rejects.toMatchObject({ isNotFound: true });
  const { revision } = await admin.run(read);
  const review = () =>
    reviewAllowances({
      meter,
      revision,
      kind: "exception",
      projectId: choir.projectId,
      site: 0,
      reason: "Pause during the recital",
    });
  expect(await choir.visitor.run(review)).toMatchObject({ ok: false });
  const proposal = await admin.run(review);
  expect.assert(proposal.ok);
  expect(
    proposal.value.sites
      .filter(({ remaining }) => remaining === 0)
      .map(({ projectId }) => projectId),
  ).toEqual([choir.projectId]);
  const token = proposal.value.token;
  expect(await choir.visitor.run(() => applyAllowances({ meter, token }))).toMatchObject({
    ok: false,
  });
  expect(await admin.run(() => applyAllowances({ meter: "search", token }))).toMatchObject({
    ok: true,
    value: { kind: "stale" },
  });
  expect(await admin.run(() => applyAllowances({ meter, token }))).toMatchObject({
    ok: true,
    value: { kind: "applied" },
  });
  const report = await choir.visitor.run(() =>
    openSiteUsage({ name: choir.params.project, days: 1 }),
  );
  expect(report?.audio).toMatchObject({ used: 0, remaining: 0, warnings: { site: "paused" } });
  expect(JSON.stringify(report)).not.toContain("recital");
  const page = await draw(choir.visitor, "/sites/choir-site/usage");
  expect(page.text).toContain("Completed transcripts stay available.");
  expect(page.text).toContain(
    "Ask the installation administrator to review the transcription limits.",
  );
  expect((await draw(admin, "/installation/usage")).text).toContain("Transcription warnings");
  await admin.run(warnAboutAudio);
  await admin.run(warnAboutAudio);
  await local.advance("5 minutes");
  const messages = (await local.emails()).filter(({ subject }) =>
    subject.startsWith("Transcription on "),
  );
  expect(messages.map(({ to }) => to).toSorted()).toEqual([named, "choir@example.com"]);
  const history = await admin.run(() => readDeeds({ area: "installation" }));
  expect(history.items.filter(({ what }) => what === "limits.audio_paused")).toHaveLength(1);
});
