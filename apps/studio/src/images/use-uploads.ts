import { StaffError, type MediaAsset, type MediaUpload, type MediaUploaded } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { refreshImages, rememberImage } from "./data.ts";

type Refusal = Extract<MediaUploaded, { status: "refused" }>["reason"];

export interface UploadItem {
  key: string;
  file: File;
  /** Shows the file from this computer while it waits. */
  preview: string;
  alt: string;
  refusal: Refusal | undefined;
  failure: Error | undefined;
}

const largestFile = 8 * 1024 * 1024;

/** Uploading the same file again would not help. The allowance starts again each month. */
export const isFinal = ({ refusal }: UploadItem) => refusal !== undefined && refusal !== "quota";

const release = (items: readonly UploadItem[]) => {
  for (const { preview } of items) URL.revokeObjectURL(preview);
};

/**
 * Holds the images a person has picked until each one is stored. An image leaves the list once it
 * is uploaded, so whatever remains still needs attention.
 */
export function useUploads(
  onUploaded: (assets: MediaAsset[], folder: string, selectionSize: number) => void,
) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [progress, setProgress] = useState<{ key: string; position: number; total: number }>();
  const run = useRef(0);
  const send = useMutation({ mutationFn: (input: MediaUpload) => api.uploadImage(input) });

  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );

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
      preview: URL.createObjectURL(file),
      alt: "",
      refusal: file.size > largestFile ? "size" : undefined,
      failure: undefined,
    }));
    setItems((current) => [...current, ...added]);
  }

  async function upload(folder: string) {
    const ready = items.filter((item) => !isFinal(item));
    const current = ++run.current;
    const uploaded: MediaAsset[] = [];
    for (const [index, { key, alt, file }] of ready.entries()) {
      if (current !== run.current) break;
      setProgress({ key, position: index + 1, total: ready.length });
      amend(key, { refusal: undefined, failure: undefined });
      try {
        const result = await send.mutateAsync({ original: file, alt: alt.trim(), folder });
        if (result.status === "refused") {
          amend(key, { refusal: result.reason });
          // Every other image would need copies too.
          if (result.reason === "quota") break;
          continue;
        }
        rememberImage(client, result.image);
        uploaded.push(result.image);
        remove(key);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        amend(key, { failure: error });
        // Without an answer from the server, the next image would fail as well.
        if (!(error instanceof StaffError)) break;
      }
    }
    if (uploaded.length) {
      toasts.add({ title: t("images.uploaded", { count: uploaded.length }) });
      refreshImages(client).catch(reportError);
    }
    if (current !== run.current) return;
    setProgress(undefined);
    if (uploaded.length) onUploaded(uploaded, folder, items.length);
  }

  return {
    items,
    /** The image on its way to the server, while there is one. */
    progress,
    add,
    describe: (key: string, alt: string) => amend(key, { alt }),
    remove,
    upload,
    /** Forgets everything that is left. An image already on its way still arrives. */
    cancel: () => {
      run.current++;
      setProgress(undefined);
      release(items);
      setItems([]);
    },
  };
}

export type Uploads = ReturnType<typeof useUploads>;
