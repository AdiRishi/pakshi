import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { readPicture } from "../../src/picture.ts";
import { png } from "../png.ts";

it("recognizes a PNG by its bytes and rejects HTML", async () => {
  const bytes = await png().bytes();
  expect(await Effect.runPromise(readPicture(bytes))).toMatchObject({
    type: "image/png",
    width: 1,
    height: 2,
  });
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  await expect(Effect.runPromise(readPicture(html))).rejects.toMatchObject({ code: "invalid" });
});
