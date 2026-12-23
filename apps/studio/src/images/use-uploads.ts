import { StaffError, type MediaAsset, type MediaUpload } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { refreshImages, rememberImage } from "./data.ts";
import { prepareImage, type Preparation } from "./prepare.ts";

export interface UploadItem {
  key: string;
  name: string;
  alt: string;
  preparation: Preparation | undefined;
  failure: Error | undefined;
}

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
  const preparing = useRef(Promise.resolve());
  const run = useRef(0);
  const send = useMutation({ mutationFn: (input: MediaUpload) => api.media.upload(input) });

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
    setItems((current) => current.filter((item) => item.key !== key));
  }

  function add(files: readonly File[]) {
    const added = files.map((file) => ({ key: crypto.randomUUID(), file }));
    setItems((current) => [
      ...current,
      ...added.map(({ key, file }) => ({
        key,
        name: file.name,
        alt: "",
        preparation: undefined,
        failure: undefined,
      })),
    ]);
    // Decoding several large photos at once can exhaust a phone's memory.
    for (const { key, file } of added) {
      preparing.current = preparing.current
        .then(async () => amend(key, { preparation: await prepareImage(file) }))
        .catch((error) => {
          amend(key, { preparation: { status: "rejected", reason: "unreadable" } });
          reportError(error);
        });
    }
  }

  async function upload(folder: string) {
    const ready = items.flatMap(({ key, alt, preparation }) =>
      preparation?.status === "ready" ? { key, alt: alt.trim(), files: preparation.files } : [],
    );
    const current = ++run.current;
    const uploaded: MediaAsset[] = [];
    for (const [index, { key, alt, files }] of ready.entries()) {
      if (current !== run.current) break;
      setProgress({ key, position: index + 1, total: ready.length });
      amend(key, { failure: undefined });
      try {
        const asset = await send.mutateAsync({ ...files, alt, folder });
        rememberImage(client, asset);
        uploaded.push(asset);
        remove(key);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        amend(key, { failure: error });
        // Only a refusal of this one file leaves the others a chance.
        if (!isRefusal(error)) break;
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
      setItems([]);
    },
  };
}

export type Uploads = ReturnType<typeof useUploads>;

export function isRefusal(error: Error) {
  return error instanceof StaffError && (error.status === 400 || error.status === 413);
}
