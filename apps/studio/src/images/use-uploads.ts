import { StaffError, type MediaAsset, type MediaUploaded, type Upload } from "@pakshi/staff";
import { acceptsType, imageTypes } from "@repo/fields/site";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { refreshImages, rememberImage } from "./data.ts";

/** `kind` means that the field does not take this type of file. */
type Refusal = Extract<MediaUploaded, { status: "refused" }>["reason"] | "kind" | "empty";

export interface UploadItem {
  key: string;
  file: File;
  /** Shows an image from this computer while it waits. */
  preview: string | undefined;
  alt: string;
  refusal: Refusal | undefined;
  failure: Error | undefined;
  /** Goes on where it stopped, unless someone has changed the details that it was started with. */
  transfer: { details: string; upload: Upload } | undefined;
}

/** What the place that asked for the files takes. */
export interface Wanted {
  accept?: readonly string[] | undefined;
  private?: boolean | undefined;
}

const largestImage = 8 * 1024 * 1024;
const heic = ["image/heic", "image/heif"];

function problemWith({ type, size }: File, accept: Wanted["accept"]): Refusal | undefined {
  if (!size) return "empty";
  // The Runtime explains what to do with a photo from an iPhone.
  if (accept && !acceptsType([...accept, ...heic], type)) return "kind";
  return size > largestImage && acceptsType(imageTypes, type) ? "size" : undefined;
}

/** Uploading the same file again would not help. The allowance starts again each month. */
export const isFinal = ({ refusal }: UploadItem) => refusal !== undefined && refusal !== "quota";

const release = (items: readonly UploadItem[]) => {
  for (const { preview } of items) if (preview) URL.revokeObjectURL(preview);
};

/**
 * Holds the files a person has picked until each one is stored. A file leaves the list once it
 * is uploaded, so whatever remains still needs attention.
 */
export function useUploads(
  onUploaded: (assets: MediaAsset[], folder: string, selectionSize: number) => void,
  wanted: Wanted = {},
) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [progress, setProgress] = useState<{
    key: string;
    position: number;
    total: number;
    /** How much of this file has arrived. */
    percent: number;
  }>();
  /** Aborted once nobody waits for the files any more. */
  const run = useRef(new AbortController());

  useEffect(() => () => run.current.abort(), []);

  function amend(key: string, change: Partial<UploadItem>) {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }

  function remove(key: string) {
    release(items.filter((item) => item.key === key));
    setItems((current) => current.filter((item) => item.key !== key));
  }

  function add(files: readonly File[]) {
    const added = files.map((file): UploadItem => ({
      key: crypto.randomUUID(),
      file,
      preview: acceptsType(imageTypes, file.type) ? URL.createObjectURL(file) : undefined,
      alt: "",
      refusal: problemWith(file, wanted.accept),
      failure: undefined,
      transfer: undefined,
    }));
    setItems((current) => [...current, ...added]);
  }

  async function upload(folder: string, isPrivate: boolean) {
    const ready = items.filter((item) => !isFinal(item));
    run.current.abort();
    const { signal } = (run.current = new AbortController());
    const uploaded: MediaAsset[] = [];
    for (const [index, { key, alt, file, transfer: earlier }] of ready.entries()) {
      if (signal.aborted) break;
      const at = { key, position: index + 1, total: ready.length };
      setProgress({ ...at, percent: 0 });
      const given = { alt: alt.trim(), folder, private: isPrivate };
      const details = JSON.stringify(given);
      const transfer =
        earlier?.details === details ? earlier : { details, upload: api.upload(file, given) };
      amend(key, { refusal: undefined, failure: undefined, transfer });
      try {
        const result = await transfer.upload.send({
          signal,
          onProgress: (bytes) =>
            setProgress({ ...at, percent: Math.floor((bytes / file.size) * 100) }),
        });
        if (result.status === "refused") {
          amend(key, { refusal: result.reason, transfer: undefined });
          // Every other image would need copies too.
          if (result.reason === "quota") break;
          continue;
        }
        rememberImage(client, result.file);
        uploaded.push(result.file);
        remove(key);
      } catch (error) {
        if (signal.aborted) break;
        if (!(error instanceof Error)) throw error;
        // The Runtime has forgotten an upload that it refuses to go on with.
        const over = error instanceof StaffError && error.status < 500;
        amend(key, { failure: error, ...(over && { transfer: undefined }) });
        // Without an answer from the server, the next file would fail as well.
        if (!(error instanceof StaffError)) break;
      }
    }
    if (uploaded.length) {
      toasts.add({ title: t("images.uploaded", { count: uploaded.length }) });
      refreshImages(client).catch(reportError);
    }
    if (signal.aborted) return;
    setProgress(undefined);
    if (uploaded.length) onUploaded(uploaded, folder, items.length);
  }

  return {
    items,
    wanted,
    /** The file on its way to the server, while there is one. */
    progress,
    add,
    describe: (key: string, alt: string) => amend(key, { alt }),
    remove,
    upload,
    /** Forgets everything that is left. A small file already on its way still arrives. */
    cancel: () => {
      run.current.abort();
      setProgress(undefined);
      release(items);
      setItems([]);
    },
  };
}

export type Uploads = ReturnType<typeof useUploads>;
