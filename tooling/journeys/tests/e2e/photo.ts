import type { Page } from "@playwright/test";

export async function photo(page: Page, width: number) {
  const image = await page.evaluate((width) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = width / 2;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot draw a walk photo");
    context.fillStyle = "#227d8c";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }, width);
  return {
    name: `jetty-${width}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(image.slice("data:image/png;base64,".length), "base64"),
  };
}
