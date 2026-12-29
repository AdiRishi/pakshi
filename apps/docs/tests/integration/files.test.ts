import { expect, it } from "vitest";

import { mine, upload } from "../../src/media";
import { local } from "../local";

it("lets the uploader reopen a PDF but denies another signed-in reader with its URL", async () => {
  const jo = { email: "jo@example.com" };
  const owner = await local.visitor(jo);
  const other = await local.visitor({ email: "ada@example.com" });
  const copy = new File(["Membership form"], "form.pdf", { type: "application/pdf" });
  await owner.run(() => upload({ copy }));
  const list = await owner.fetch("/papers");
  expect(list.status).toBe(200);
  const url = /<a href="([^"]+)">form\.pdf<\/a>/u.exec(await list.text())?.[1];
  expect.assert(url);
  expect(await other.run(() => mine())).toEqual([]);
  expect((await other.fetch(url)).status).toBe(403);

  await local.advance("2 days");
  const returning = await local.visitor(jo);
  expect(await (await returning.fetch(url)).text()).toBe("Membership form");
});

it("shows a published photo and serves its image to a signed-out reader", async () => {
  const reader = await local.visitor();
  const pixel = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  );
  await local.publish("photo", {
    caption: "Race day",
    picture: new File([pixel], "race.png", { type: "image/png" }),
  });
  const page = await reader.fetch("/photo");
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("<figcaption>Race day</figcaption>");
  const url = /<img\b[^>]* src="([^"]+)"/u.exec(html)?.[1];
  expect.assert(url);
  const image = await reader.fetch(url);
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(await image.bytes()).toEqual(pixel);
});
