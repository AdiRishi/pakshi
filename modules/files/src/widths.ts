/** The widths in pixels that `?width=` accepts at the end of an image's address. */
export const imageWidths = [320, 640, 1280, 1920, 2560] as const;
export type ImageWidth = (typeof imageWidths)[number];
