/**
 * The widths in pixels that `?width=` accepts at the end of a picture's address. 828 is what most
 * phones need, whose screens have two pixels for each one of the page.
 */
export const imageWidths = [320, 640, 828, 1280, 1920, 2560] as const;
export type ImageWidth = (typeof imageWidths)[number];
