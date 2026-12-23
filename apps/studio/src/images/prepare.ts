import type { MediaSize, MediaUpload } from "@pakshi/staff";

const largestOriginal = 8 * 1024 * 1024;
const largestVariant = 2 * 1024 * 1024;
const mostPixels = 24_000_000;

export const acceptedTypes = "image/jpeg,image/png,image/webp";

export type Rejection = "type" | "size" | "pixels" | "unreadable" | "detailed";
export type PreparedFiles = Pick<MediaUpload, "original" | "small" | "large">;
export type Preparation =
  | { status: "ready"; files: PreparedFiles; preview: string }
  | { status: "rejected"; reason: Rejection };

interface VariantSize {
  size: MediaSize;
  width: number;
  height: number;
}

/** The server recalculates these sizes and refuses an upload that differs by one pixel. */
export function variantSizes(width: number, height: number): VariantSize[] {
  const scaled = (size: MediaSize, limit: number) => {
    const next = Math.min(limit, width);
    return { size, width: next, height: Math.max(1, Math.round((height * next) / width)) };
  };
  return width > 640 ? [scaled("small", 640), scaled("large", 1280)] : [scaled("small", 640)];
}

/** Reads the format from the file itself, because a file's name and stated type can be wrong. */
export function imageType(bytes: Uint8Array) {
  const text = String.fromCharCode(...bytes.subarray(0, 12));
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("RIFF") && text.startsWith("WEBP", 8)) return "image/webp";
  return undefined;
}

/** Some systems allow names that the server refuses, such as ones with slashes or line breaks. */
export function safeFilename(name: string) {
  const cleaned = name
    .replaceAll(/[/\\\p{Cc}]+/gu, " ")
    .trim()
    .slice(-255)
    .trim();
  return /^\.{0,2}$/.test(cleaned) ? "image" : cleaned;
}

function draw(bitmap: ImageBitmap, { width, height }: Pick<VariantSize, "width" | "height">) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't resize images.");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  return { canvas, context };
}

type Drawing = ReturnType<typeof draw>;

function isTransparent({ canvas, context }: Drawing) {
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] !== 255) return true;
  }
  return false;
}

async function encodeAs({ canvas }: Drawing, type: string, quality: number) {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
  // A browser that can't write the requested format answers with a PNG.
  return blob?.type === type && blob.size <= largestVariant ? blob : undefined;
}

async function encode(drawing: Drawing) {
  const webp =
    (await encodeAs(drawing, "image/webp", 0.82)) ?? (await encodeAs(drawing, "image/webp", 0.6));
  if (webp) return webp;
  if (isTransparent(drawing)) {
    const png = await encodeAs(drawing, "image/png", 1);
    if (png) return png;
    const { canvas, context } = drawing;
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  return (
    (await encodeAs(drawing, "image/jpeg", 0.82)) ?? (await encodeAs(drawing, "image/jpeg", 0.5))
  );
}

/**
 * Makes the sizes a site serves, so the server never has to process an image. Decoding turns a
 * photo the right way up, and drawing it leaves behind the camera's details, such as the location.
 */
export async function prepareImage(file: File): Promise<Preparation> {
  if (file.size > largestOriginal) return { status: "rejected", reason: "size" };
  const type = imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!type) return { status: "rejected", reason: "type" };

  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap) return { status: "rejected", reason: "unreadable" };
  try {
    if (bitmap.width * bitmap.height > mostPixels) return { status: "rejected", reason: "pixels" };
    const variants: Partial<Record<MediaSize, File>> = {};
    for (const variant of variantSizes(bitmap.width, bitmap.height)) {
      const blob = await encode(draw(bitmap, variant));
      if (!blob) return { status: "rejected", reason: "detailed" };
      variants[variant.size] = new File([blob], variant.size, { type: blob.type });
    }
    const { small, large } = variants;
    const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
    const thumbnail = {
      width: Math.max(1, bitmap.width * scale),
      height: Math.max(1, bitmap.height * scale),
    };
    if (!small) return { status: "rejected", reason: "unreadable" };
    return {
      status: "ready",
      files: {
        original: new File([file], safeFilename(file.name), { type }),
        small,
        ...(large && { large }),
      },
      // Studio's content security policy blocks object URLs.
      preview: draw(bitmap, thumbnail).canvas.toDataURL(),
    };
  } finally {
    bitmap.close();
  }
}
