import { expect, it } from "vitest";

import { collection, openSite, siteOf } from "../site.ts";

const linesOf = async (words: File | { readonly at: number; readonly text: string }[]) => {
  const site = await openSite(
    siteOf({ talks: collection("records", { words: { kind: "transcript" } }) }),
  );
  const { id } = await site.create(
    "talks",
    { words: words instanceof File ? { $file: 0 } : { $lines: words } },
    { files: words instanceof File ? [words] : [], visitor: null },
  );
  const talk = await site.get("talks", String(id));
  return talk?.words;
};

it("reads captions that YouTube wrote without repeating what stays on the screen", async () => {
  const captions = `WEBVTT
Kind: captions

00:00:00.160 --> 00:00:02.230 align:start position:0%
 
good<00:00:00.480><c> evening</c>

00:00:02.230 --> 00:00:02.240 align:start position:0%
good evening
 

00:00:02.240 --> 00:01:04.390 align:start position:0%
good evening
Tom<00:00:03.000><c> &amp;</c><00:00:03.100><c> Asha</c>`;
  expect(await linesOf(new File([captions], "talk.en.vtt"))).toMatchObject({
    $transcript: {
      lines: [
        { at: 0.16, text: "good evening" },
        { at: 2.24, text: "Tom & Asha" },
      ],
      plain: "good evening Tom & Asha",
    },
  });
});

it("reads the accents of a file from an old Windows program", async () => {
  const srt = "1\r\n01:02:03,500 --> 01:02:05,000\r\n{\\an8}<i>L'\xe9t\xe9</i>\r\ncommence\r\n";
  const bytes = Uint8Array.from(srt, (letter) => letter.charCodeAt(0));
  expect(await linesOf(new File([bytes], "talk.srt"))).toMatchObject({
    $transcript: { lines: [{ at: 3723.5, text: "L'été commence" }] },
  });
});

it("makes subtitles of the lines that staff corrected", async () => {
  const lines = [
    { at: 0.5, text: "Tom & Asha: 3 < 4" },
    { at: 3723.25, text: "Good\n\nnight" },
    { at: 3730, text: "  " },
  ];
  expect(await linesOf(lines)).toMatchObject({
    $transcript: {
      lines: [
        { at: 0.5, text: "Tom & Asha: 3 < 4" },
        { at: 3723.25, text: "Good night" },
      ],
    },
  });
});
