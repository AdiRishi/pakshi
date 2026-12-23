import { InvalidMedia, type makeMedia } from "@pakshi/media-runtime";
import { MediaId, MediaQuery, MediaSize, MediaUpdate, MediaUpload } from "@repo/media-contract";
import { mediaUploadType } from "@repo/permissions";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const strict = { onExcessProperty: "error" } as const;
const decodeQuery = Schema.decodeUnknownOption(
  Schema.Struct({
    ...MediaQuery.fields,
    archived: Schema.optionalKey(Schema.fromJsonString(Schema.Boolean)),
  }),
  strict,
);
const decodeUpdate = Schema.decodeOption(Schema.fromJsonString(MediaUpdate), strict);
const decodeUpload = Schema.decodeUnknownOption(MediaUpload, strict);
const validId = Schema.is(MediaId);
const validSize = Schema.is(MediaSize);

const invalid = () => new Response("Invalid request", { status: 400 });
const missing = () => new Response("Not found", { status: 404 });
const tooLarge = () => new Response("Upload too large", { status: 413 });
const limit = 13 * 1024 * 1024;

async function readUpload(request: Request) {
  const type = mediaUploadType(request);
  if (!type) return new Response("Expected multipart upload", { status: 415 });
  if (!request.body) return invalid();
  if (Number(request.headers.get("Content-Length")) > limit) return tooLarge();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) return tooLarge();
    chunks.push(chunk);
  }
  const multipart = new Response(new Blob(chunks), { headers: { "Content-Type": type } });
  const parts = await multipart.formData().catch(() => null);
  if (!parts) return invalid();
  const entries = [...parts];
  if (new Set(parts.keys()).size !== entries.length) return invalid();
  const upload = decodeUpload(Object.fromEntries(entries));
  return Option.isSome(upload) ? upload.value : invalid();
}

export async function routeMedia(request: Request, media: ReturnType<typeof makeMedia>) {
  const { pathname, searchParams } = new URL(request.url);
  const [, , id, size, extra] = pathname.split("/");
  const { method } = request;
  try {
    if (id === undefined) {
      if (method === "GET") {
        const query = decodeQuery(Object.fromEntries(searchParams));
        if (Option.isNone(query)) return invalid();
        return Response.json(await media.list(query.value));
      }
      if (method !== "POST") return missing();
      const upload = await readUpload(request);
      if (upload instanceof Response) return upload;
      return Response.json(await media.upload(upload));
    }
    if (!validId(id) || extra !== undefined) return missing();
    if (size !== undefined) {
      if (method !== "GET" || (size !== "original" && !validSize(size))) return missing();
      return await media.file(id, size);
    }
    if (method === "GET") return Response.json(await media.get(id));
    if (method !== "PUT") return missing();
    const input = decodeUpdate(await request.text());
    if (Option.isNone(input)) return invalid();
    const updated = await media.update(id, input.value);
    return updated ? Response.json(updated) : new Response("Asset changed", { status: 409 });
  } catch (error) {
    if (error instanceof InvalidMedia) return invalid();
    throw error;
  }
}
