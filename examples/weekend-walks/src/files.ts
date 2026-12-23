import { type Question, type UploadResult, fileTypes } from "@pakshi/forms";

import type { Locale } from "./locale";

export type FileQuestion = Extract<Question, { control: "file" }>;
type FileType = FileQuestion["accept"][number];

export interface Attachment {
  file: File;
  filename: string;
  /** Missing until the visitor continues, so a file they replace or remove never leaves the browser. */
  upload?: { id: string; revision: number; at: number };
}

const names: Record<FileType, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
};

const extensions: Record<FileType, RegExp> = {
  "application/pdf": /.\.pdf$/iu,
  "image/jpeg": /.\.jpe?g$/iu,
  "image/png": /.\.png$/iu,
  "image/webp": /.\.webp$/iu,
};

/** Browsers don't know the type of every file, and the server compares it with the name's ending. */
function typeOf(filename: string) {
  return fileTypes.find((type) => extensions[type].test(filename));
}

/** Drops what the server refuses in a name, and keeps the end of a long one for its extension. */
export function attach(file: File): Attachment {
  const filename = file.name
    .slice(-255)
    .replaceAll(/[/\\:\p{Cc}\p{Cf}\p{Cs}]+/gu, " ")
    .trim();
  return { file, filename };
}

export function fileProblem({ accept, maxBytes }: FileQuestion, { file, filename }: Attachment) {
  const type = typeOf(filename);
  if (!type || !accept.includes(type)) return "fileType";
  if (file.size === 0) return "fileEmpty";
  if (file.size > maxBytes) return "fileSize";
}

/** The server keeps an unsent file for an hour, and only for the questions it was sent with. */
export function isUploaded({ upload }: Attachment, revision: number) {
  return upload?.revision === revision && Date.now() - upload.at < 60 * 60 * 1000;
}

export function describeTypes({ accept }: FileQuestion, locale: Locale) {
  return new Intl.ListFormat(locale, { type: "disjunction" }).format(
    fileTypes.filter((type) => accept.includes(type)).map((type) => names[type]),
  );
}

/** Rounds up, so a file just over a limit never seems to fit. */
export function describeSize(bytes: number, locale: Locale) {
  const megabyte = 1024 * 1024;
  const large = bytes >= megabyte;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: large ? "megabyte" : "kilobyte",
    maximumFractionDigits: large ? 1 : 0,
    roundingMode: "ceil",
  }).format(bytes / (large ? megabyte : 1024));
}

/** A file belongs to the guest that uploads it, so two tabs must never create two guests at once. */
export async function continueAsGuest() {
  const guest = await navigator.locks.request("weekend-walks-guest", () =>
    fetch("/api/guest", { method: "POST" }),
  );
  if (!guest.ok) throw new Error("Guest unavailable");
}

interface Upload {
  question: string;
  revision: number;
  attachment: Attachment;
  signal: AbortSignal;
  onProgress: (progress: number) => void;
}

export async function uploadFile({
  question,
  revision,
  attachment: { file, filename },
  signal,
  onProgress,
}: Upload) {
  await continueAsGuest();
  signal.throwIfAborted();
  return new Promise<UploadResult>((resolve, reject) => {
    // fetch can't report how much of a file it has sent.
    const request = new XMLHttpRequest();
    request.open("POST", "/api/group-enquiry/upload");
    request.responseType = "json";
    request.setRequestHeader("Content-Type", typeOf(filename) ?? file.type);
    request.setRequestHeader("X-Pakshi-Revision", String(revision));
    request.setRequestHeader("X-Pakshi-Question", encodeURIComponent(question));
    request.setRequestHeader("X-Pakshi-Filename", encodeURIComponent(filename));
    request.setRequestHeader("X-Pakshi-Size", String(file.size));
    request.upload.addEventListener("progress", ({ loaded, total }) => onProgress(loaded / total));
    request.addEventListener("load", () => {
      if (request.status === 200 && request.response) resolve(request.response);
      else reject(new Error("Upload unavailable"));
    });
    request.addEventListener("error", () => reject(new Error("Upload interrupted")));
    request.addEventListener("abort", () => reject(new Error("Upload cancelled")));
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}
