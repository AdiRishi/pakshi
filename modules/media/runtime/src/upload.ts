import { MediaUpload } from "@repo/media-contract";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownOption(MediaUpload, { onExcessProperty: "error" });
/** Room for the largest original and the text beside it. A larger one gets its reason later. */
const limit = 24 * 1024 * 1024;

const refused = (status: number, message: string) => new Response(message, { status });

/** Reads a multipart upload, or answers why it cannot be one. */
export async function readUpload(request: Request): Promise<MediaUpload | Response> {
  if (request.method !== "POST") return refused(405, "Use POST to upload an image.");
  const type = request.headers.get("Content-Type");
  if (!type?.toLowerCase().startsWith("multipart/form-data"))
    return refused(415, "Expected a multipart upload.");
  const tooLarge = () => refused(413, "The upload is too large.");
  if (Number(request.headers.get("Content-Length")) > limit) return tooLarge();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > limit) return tooLarge();
    chunks.push(chunk);
  }
  const multipart = new Response(new Blob(chunks), { headers: { "Content-Type": type } });
  const parts = await multipart.formData().catch(() => null);
  const entries = parts ? [...parts] : [];
  const upload = decode(Object.fromEntries(entries));
  return Option.isSome(upload) && Object.keys(upload.value).length === entries.length
    ? upload.value
    : refused(400, "Invalid image upload.");
}
