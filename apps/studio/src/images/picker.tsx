import type { MediaAsset } from "@pakshi/staff";
import { acceptsType, imageTypes } from "@repo/fields/site";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { LoadFailed } from "../components/states.tsx";
import { useSession } from "../session.ts";
import { ChooseFiles, DropHint, useFileDrop } from "./choose-files.tsx";
import { rememberImage, useImages, type ImageFilter } from "./data.ts";
import { FolderTabs } from "./folder-tabs.tsx";
import { UploadDialog } from "./upload-dialog.tsx";
import { useUploads } from "./use-uploads.ts";
import { Frames, moveFocus, Tile, tileClass, Wall } from "./wall.tsx";

interface ImagePickerProps {
  title: string;
  /** What the image is for. */
  field: string;
  /** The IDs of those that the field has already. */
  chosen: readonly string[];
  /** Types as in HTML, such as `audio/*`. */
  accept: readonly string[];
  /** Whether the field takes files that only the site's code hands out. */
  private: boolean;
  onPick: (id: string) => void;
  onClose: () => void;
}

export function ImagePicker({
  title,
  field,
  chosen,
  accept,
  private: isPrivate,
  onPick,
  onClose,
}: ImagePickerProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const canManage = can(useSession(), "media.manage");
  const [filter, setFilter] = useState<ImageFilter>({});
  const wanted = { accept, private: isPrivate };
  const images = useImages({ ...filter, ...wanted });
  const uploads = useUploads(([first], _folder, selectionSize) => {
    if (first && selectionSize === 1) pick(first);
    else setFilter({});
  }, wanted);
  const drop = useFileDrop(canManage && !uploads.progress, uploads.add);

  function pick(asset: MediaAsset) {
    rememberImage(client, asset);
    onPick(asset.id);
    onClose();
  }

  const takesImages = imageTypes.some((type) => acceptsType(accept, type));
  const empty = images.data?.pages[0]?.items.length === 0;
  const filtered = Boolean(filter.q) || filter.folder !== undefined;
  return (
    <Dialog open size="wide" onClose={onClose} title={title} description={field}>
      <div {...drop.handlers} className="relative">
        <div className="mt-4 grid grid-cols-1 gap-3">
          <div className="flex flex-wrap gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <SearchBox
                label={t("images.search")}
                value={filter.q ?? ""}
                onChange={(q) => setFilter({ ...filter, q: q || undefined })}
              />
            </div>
            {canManage && (
              <ChooseFiles accept={accept} onFiles={uploads.add}>
                {t("images.upload")}
              </ChooseFiles>
            )}
          </div>
          {canManage && takesImages && (
            <p className="text-muted text-right">{t("images.formats")}</p>
          )}
          <FolderTabs
            folders={images.data?.pages[0]?.folders ?? []}
            value={filter.folder}
            onChange={(folder) => setFilter({ ...filter, folder })}
          />
        </div>
        <div className="-mx-1 h-[55dvh] overflow-y-auto overscroll-contain px-1 pt-4 pb-1">
          {images.isPending && (
            <output className="animate-late block">
              <span className="sr-only">{t("common.loading")}</span>
              <Frames />
            </output>
          )}
          {images.isError && !images.data && (
            <LoadFailed error={images.error} retry={() => images.refetch()} />
          )}
          {empty ? (
            <>
              <p className="font-semibold">{t(filtered ? "images.emptySearch" : "images.empty")}</p>
              <p className="text-muted mt-1 text-pretty">
                {t(filtered ? "images.emptySearchHelp" : "images.emptyReadHelp")}
              </p>
            </>
          ) : (
            <Wall images={images}>
              {(asset) => (
                <button
                  type="button"
                  aria-pressed={chosen.includes(asset.id)}
                  onClick={() => pick(asset)}
                  onKeyDown={moveFocus}
                  className={tileClass}
                >
                  <Tile asset={asset} chosen={chosen.includes(asset.id)} />
                </button>
              )}
            </Wall>
          )}
        </div>
        {drop.over && <DropHint />}
        <DialogActions>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
        </DialogActions>
        {uploads.items.length > 0 && (
          <UploadDialog uploads={uploads} initialFolder={filter.folder ?? ""} />
        )}
      </div>
    </Dialog>
  );
}
