import { describe, expect, it } from "vitest";

import { imageType, safeFilename, variantSizes } from "../../../src/images/prepare.ts";

describe("the sizes a photo is uploaded in", () => {
  it("sends one size when the photo is already small enough", () => {
    expect(variantSizes(640, 400)).toEqual([{ size: "small", width: 640, height: 400 }]);
  });

  it("adds a large size as soon as the small one has to shrink, without enlarging it", () => {
    expect(variantSizes(641, 400)).toEqual([
      { size: "small", width: 640, height: 399 },
      { size: "large", width: 641, height: 400 },
    ]);
  });

  it("limits the large size by width, even for an upright photo", () => {
    expect(variantSizes(3000, 4000)).toEqual([
      { size: "small", width: 640, height: 853 },
      { size: "large", width: 1280, height: 1707 },
    ]);
  });

  it("keeps a hairline image at least one pixel tall", () => {
    expect(variantSizes(3000, 1).map(({ height }) => height)).toEqual([1, 1]);
  });
});

describe("recognising a file", () => {
  const bytes = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));

  it.each([
    ["\xff\xd8\xff\xe1", "image/jpeg"],
    ["\x89PNG\r\n\x1a\n", "image/png"],
    ["RIFF\x24\x00\x00\x00WEBPVP8 ", "image/webp"],
    ["GIF89a", undefined],
    ["RIFF\x24\x00\x00\x00WAVEfmt ", undefined],
    ["<svg xmlns", undefined],
  ])("reads %j as %s", (content, type) => {
    expect(imageType(bytes(content))).toBe(type);
  });
});

describe("a file's name", () => {
  it("loses the characters a server refuses", () => {
    expect(safeFilename(" walks\\harbour\nloop.jpg ")).toBe("walks harbour loop.jpg");
  });

  it("keeps its extension when it is too long", () => {
    const name = safeFilename(`${"a".repeat(300)}.jpg`);
    expect(name).toHaveLength(255);
    expect(name.endsWith(".jpg")).toBe(true);
  });

  it("is replaced when nothing usable is left", () => {
    expect(safeFilename("//")).toBe("image");
  });
});
