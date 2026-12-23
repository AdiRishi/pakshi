import type { UploadInput } from "@repo/forms-contract";
import { inspectImage, InvalidMedia } from "@repo/static-image";
import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFName,
  type PDFObject,
  PDFPageLeaf,
  PDFPageTree,
  PDFParser,
  PDFStream,
} from "pdf-lib";

const extensions = {
  "image/jpeg": /.+\.jpe?g$/iu,
  "image/png": /.+\.png$/iu,
  "image/webp": /.+\.webp$/iu,
  "application/pdf": /.+\.pdf$/iu,
};

export function acceptsFilename({ filename, type }: UploadInput) {
  return extensions[type].test(filename);
}

const active = new Set([
  "AA",
  "OpenAction",
  "JS",
  "JavaScript",
  "Launch",
  "GoToR",
  "GoToE",
  "SubmitForm",
  "ImportData",
  "RichMedia",
  "Movie",
  "Sound",
  "Rendition",
  "EmbeddedFile",
  "EmbeddedFiles",
  "FileAttachment",
  "XFA",
  "3D",
]);

function hasActiveContent(object: PDFObject): boolean {
  if (object instanceof PDFName) {
    const name = object
      .decodeText()
      .replace(/#([0-9a-f]{2})/giu, (_, code: string) =>
        String.fromCharCode(Number.parseInt(code, 16)),
      );
    return active.has(name);
  }
  if (object instanceof PDFStream) return hasActiveContent(object.dict);
  if (object instanceof PDFArray) return object.asArray().some(hasActiveContent);
  if (object instanceof PDFDict) {
    return object.entries().some(([key, value]) => {
      if (object instanceof PDFCatalog && key === PDFName.of("OpenAction")) {
        const action = object.lookup(key);
        const local =
          action instanceof PDFArray ||
          (action instanceof PDFDict &&
            action.lookup(PDFName.of("S")) === PDFName.of("GoTo") &&
            !action.has(PDFName.of("Next")));
        return !local || hasActiveContent(value);
      }
      return hasActiveContent(key) || hasActiveContent(value);
    });
  }
  return false;
}

async function validPdf(bytes: Uint8Array) {
  // The parser recovers documents with missing trailers or unrelated leading bytes.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/u.test(decoder.decode(bytes.subarray(0, 9)))) return false;
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/u.exec(decoder.decode(bytes.subarray(-1024)));
  if (!trailer) return false;
  const offset = Number(trailer[1]);
  if (!/^(?:xref\s|\d+\s+\d+\s+obj\b)/u.test(decoder.decode(bytes.subarray(offset, offset + 64))))
    return false;
  try {
    const context = await PDFParser.forBytesWithOptions(bytes, Infinity, true).parseDocument();
    if (context.trailerInfo.Encrypt) return false;
    const catalog = context.lookup(context.trailerInfo.Root);
    if (!(catalog instanceof PDFCatalog)) return false;
    const pages = catalog.Pages();
    if (!(pages instanceof PDFPageTree) || pages.Count().asNumber() < 1) return false;
    const objects = context.enumerateIndirectObjects();
    return (
      objects.some(([, object]) => object instanceof PDFPageLeaf) &&
      !objects.some(([, object]) => hasActiveContent(object))
    );
  } catch {
    return false;
  }
}

export async function readFile(request: Request, { size, type }: UploadInput) {
  if (!request.body) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for await (const chunk of request.body) {
    if (offset + chunk.length > size) return null;
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== size) return null;
  if (type === "application/pdf") return (await validPdf(bytes)) ? bytes : null;
  try {
    return inspectImage(bytes.buffer, true).type === type ? bytes : null;
  } catch (error) {
    if (error instanceof InvalidMedia) return null;
    throw error;
  }
}
