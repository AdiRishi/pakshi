import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { guides } from "../support/guide.ts";
import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const mebibyte = 1024 * 1024;
const anything = { image: false, types: null, maxMb: null };

/** Bytes that show when a part is missing or in the wrong place. */
function videoOf(size: number) {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 4096) bytes[index] = (index / 4096) % 251;
  return new File([bytes], "talk.mp4", { type: "video/mp4", lastModified: 1 });
}

const digest = async (body: ArrayBuffer) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", body)).toHex();

it("goes on with an upload that was interrupted, for the same person only", async () => {
  await openSite(siteOf({}));
  const olga = await openAsOwner();
  const ravi = await openAsColleague(olga, "Ravi", "manager");
  const video = videoOf(17 * mebibyte);
  const start = {
    name: video.name,
    type: video.type,
    bytes: video.size,
    modified: video.lastModified,
    accepts: anything,
  };
  const { id, partBytes, arrived } = await olga.call("files.start_upload", start);
  expect(arrived).toEqual([]);
  const put = async (number: number, body: Blob, studio = olga) =>
    (await studio.send(`/staff/uploads/${id}/${number}`, { method: "PUT", body })).json();
  expect(await put(1, video.slice(0, partBytes))).toEqual({ ok: null });
  // The connection is lost in the middle of the second part.
  expect(await put(2, video.slice(partBytes, partBytes + mebibyte))).toMatchObject({
    refused: { code: "condition" },
  });
  expect(await put(2, video.slice(partBytes, 2 * partBytes), ravi)).toMatchObject({
    refused: { code: "not_found" },
  });
  await expect(olga.call("files.finish_upload", { id })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await olga.call("files.start_upload", start)).toMatchObject({ id, arrived: [1] });

  const progress: number[] = [];
  const file = await olga.upload(video, {
    accepts: anything,
    onProgress: (share) => progress.push(share),
  });
  expect(progress[0]).toBeGreaterThan(0);
  expect(progress[0]).toBeLessThan(1);
  expect(progress).toEqual(progress.toSorted((a, b) => a - b));
  expect(progress.at(-1)).toBe(1);
  expect(file).toMatchObject({ id, name: "talk.mp4", type: "video/mp4", bytes: video.size });
  const saved = await olga.get(file.url);
  expect(await digest(await saved.arrayBuffer())).toBe(await digest(await video.arrayBuffer()));
  await expect(ravi.call("files.finish_upload", { id })).rejects.toMatchObject({
    code: "not_found",
  });
  // The answer was lost, so Studio asks again.
  expect(await olga.call("files.finish_upload", { id })).toMatchObject({ id });
});

it("refuses a page that is called a picture", async () => {
  await openSite(guides);
  const olga = await openAsOwner();
  const page = new File(["<script>alert(1)</script>"], "owl.png", { type: "image/png" });
  await expect(
    olga.upload(page, { accepts: { image: true, types: null, maxMb: null } }),
  ).rejects.toMatchObject({ code: "invalid" });
  const library = await olga.call("media.list", {
    search: null,
    kind: "all",
    show: "all",
    orderBy: "newest",
    limit: 50,
    cursor: null,
  });
  expect(library.items).toEqual([]);
});

it("stores a video that staff add in two places at once", async () => {
  await openSite(siteOf({}));
  const olga = await openAsOwner();
  const video = videoOf(17 * mebibyte);
  const upload = () => olga.upload(video, { accepts: anything });
  const files = await Promise.all([upload(), upload()]);
  const sent = await digest(await video.arrayBuffer());
  for (const { url } of files) {
    const saved = await olga.get(url);
    expect(await digest(await saved.arrayBuffer())).toBe(sent);
  }
});

it("lets staff cancel a video while the connection is down and send it again", async () => {
  await openSite(siteOf({}));
  const olga = await openAsOwner();
  const video = videoOf(17 * mebibyte);
  const lost = Promise.withResolvers<void>();
  let isDown = true;
  const studio = createStaffClient({
    send: async (path, init) => {
      if (!isDown || init.method !== "PUT") return olga.send(path, init);
      lost.resolve();
      throw new TypeError("Failed to fetch");
    },
  });
  const cancel = new AbortController();
  const cancelled = studio.upload(video, { accepts: anything, signal: cancel.signal });
  await lost.promise;
  // By now it waits a second before it sends the part again.
  await scheduler.wait(50);
  cancel.abort();
  await expect(
    Promise.race([cancelled, scheduler.wait(500).then(() => "still waiting")]),
  ).rejects.toBe(cancel.signal.reason);

  isDown = false;
  expect(await studio.upload(video, { accepts: anything })).toMatchObject({ bytes: video.size });
});
