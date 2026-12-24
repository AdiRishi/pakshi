import { decodeInput, InvalidInput } from "@pakshi/runtime";
import { MediaUpload } from "@repo/media-contract";
import * as Effect from "effect/Effect";

const decode = decodeInput(MediaUpload);
/** Room for the largest original and the text beside it. A larger one gets its reason later. */
const limit = 24 * 1024 * 1024;

const refused = (status: number, message: string) => new Response(message, { status });

/** Reads a multipart form, or answers why the request cannot hold one. */
async function readForm(request: Request): Promise<FormData | Response> {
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
  return multipart.formData().catch(() => refused(400, "The multipart form is not complete."));
}

/** Reads what staff upload, or answers why it cannot be an upload. */
export const readUpload = Effect.fnUntraced(function* (request: Request) {
  const form = yield* Effect.promise(() => readForm(request));
  if (form instanceof Response) return form;
  const repeated = [...new Set(form.keys())].filter((name) => form.getAll(name).length > 1);
  if (repeated.length)
    return yield* new InvalidInput({ message: `Send ${repeated.join(", ")} only once.` });
  return yield* decode(Object.fromEntries(form));
});
