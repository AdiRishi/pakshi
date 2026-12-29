import { expect, it } from "vitest";

import { collection, openSite, siteOf } from "../site.ts";

async function upload(words: File) {
  const site = await openSite(
    siteOf({ talks: collection("records", { words: { kind: "transcript" } }) }),
  );
  const { id } = await site.create("talks", { words: { $file: 0 } }, { files: [words] });
  return {
    read: async () => (await site.get("talks", id))?.words,
    correct: (lines: { at: number; end: number; text: string }[]) =>
      site.update("talks", id, { words: { $lines: lines } }),
  };
}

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
  const transcript = await upload(new File([captions], "talk.en.vtt"));
  expect(await transcript.read()).toMatchObject({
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
  const transcript = await upload(new File([bytes], "talk.srt"));
  expect(await transcript.read()).toMatchObject({
    $transcript: { lines: [{ at: 3723.5, text: "L'été commence" }] },
  });
});

it("keeps the times of a subtitle file whose lines staff corrected", async () => {
  const srt = `1
00:00:00,500 --> 00:00:03,250
Tom &amp; <i>Asah</i>

2
01:02:03,250 --> 01:02:05,000
Bye`;
  const transcript = await upload(new File([srt], "talk.srt"));
  expect(await transcript.read()).toMatchObject({
    $transcript: {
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
  await transcript.correct(corrected);
  expect(await transcript.read()).toMatchObject({
    $transcript: {
      lines: [
        { at: 0.5, end: 3.25, text: "Tom & Asha: 3 < 4" },
        { at: 3723.25, end: 3725, text: "Good night" },
      ],
    },
  });
});
