import { expect, it } from "vitest";

import { collection, openSite, siteOf } from "../site.ts";

it("keeps the times of a subtitle file whose lines staff corrected", async () => {
  const srt = `1
00:00:00,500 --> 00:00:03,250
Tom &amp; <i>Asah</i>

2
01:02:03,250 --> 01:02:05,000
Bye`;
  const site = await openSite(
    siteOf({ talks: collection("records", { words: { kind: "transcript" } }) }),
  );
  const { id } = await site.create(
    "talks",
    { words: { $file: 0 } },
    { files: [new File([srt], "talk.srt")] },
  );
  const read = async () => (await site.get("talks", id))?.words;
  expect(await read()).toMatchObject({
    $transcript: {
      plain: "Tom & Asah Bye",
      lines: [
        { at: 0.5, end: 3.25, text: "Tom & Asah" },
        { at: 3723.25, end: 3725, text: "Bye" },
      ],
    },
  });
  const corrected = [
    { at: 0.5, end: 3.25, text: "Tom & Asha: 3 < 4" },
    { at: 3723.25, end: 3725, text: "Good\n\nnight" },
    { at: 3730, end: 3731, text: "  " },
  ];
  await site.update("talks", id, { words: { $lines: corrected } });
  expect(await read()).toMatchObject({
    $transcript: {
      plain: "Tom & Asha: 3 < 4 Good night",
      lines: [
        { at: 0.5, end: 3.25, text: "Tom & Asha: 3 < 4" },
        { at: 3723.25, end: 3725, text: "Good night" },
      ],
    },
  });
});
