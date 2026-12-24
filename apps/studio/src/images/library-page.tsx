import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Segments } from "../components/segments.tsx";
import { Empty, LoadFailed } from "../components/states.tsx";
import { useSession } from "../session.ts";
import { ChooseFiles, DropHint, useFileDrop } from "./choose-files.tsx";
import { rememberImage, useImages, type ImageFilter } from "./data.ts";
import { FolderTabs } from "./folder-tabs.tsx";
import { UploadDialog } from "./upload-dialog.tsx";
import { useUploads } from "./use-uploads.ts";
import { Frames, moveFocus, Tile, tileClass, Wall } from "./wall.tsx";

export function LibraryPage() {
  const { t } = useTranslation();
  const session = useSession();
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/images" });
  const filter = useSearch({ from: "/images" });
  const { q, folder, archived = false } = filter;
  const canManage = can(session, "media.manage");
  const images = useImages(filter);

  function show(change: ImageFilter, options?: { replace?: boolean; ignoreBlocker?: boolean }) {
    navigate({
      to: "/images",
      ...options,
      search: (previous) => ({ ...previous, ...change }),
    }).catch(reportError);
  }

  const uploads = useUploads((_, uploadedTo) => {
    const visible = !archived && !q && (folder === undefined || folder === uploadedTo);
    if (!visible) {
      // Images that failed stay in the dialog, which this move leaves open.
      show({ q: undefined, folder: uploadedTo, archived: undefined }, { ignoreBlocker: true });
    }
  });
  const drop = useFileDrop(canManage && !uploads.progress, uploads.add);

  return (
    <div className="relative h-full" {...drop.handlers}>
      <title>{t("images.title")}</title>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-6xl px-5 pt-5 pb-16 lg:px-8 lg:pt-10">
          <header className="grid grid-cols-1 gap-4">
            <div className="flex min-h-10 items-center justify-between gap-4 lg:min-h-9">
              <h1 className="text-xl">{t("images.title")}</h1>
              {canManage && (
                <ChooseFiles variant="primary" onFiles={uploads.add}>
                  {t("images.upload")}
                </ChooseFiles>
              )}
            </div>
            {canManage && <p className="text-muted -mt-2 text-right">{t("images.formats")}</p>}
            <div className="flex flex-wrap gap-2">
              <div className="min-w-0 flex-1 basis-56">
                <SearchBox
                  label={t("images.search")}
                  value={q ?? ""}
                  onChange={(next) => show({ q: next || undefined }, { replace: true })}
                />
              </div>
              <div className="basis-60 max-sm:flex-1">
                <Segments
                  label={t("images.status")}
                  value={archived ? "archived" : "active"}
                  onChange={(status) => show({ archived: status === "archived" || undefined })}
                  options={[
                    { value: "active", label: t("images.active") },
                    { value: "archived", label: t("images.archived") },
                  ]}
                />
              </div>
            </div>
            <FolderTabs
              folders={images.data?.pages[0]?.folders ?? []}
              value={folder}
              onChange={(next) => show({ folder: next })}
            />
          </header>

          <div className="pt-6">
            {images.isPending && (
              <output className="animate-late block">
                <span className="sr-only">{t("common.loading")}</span>
                <Frames />
              </output>
            )}
            {images.isError && !images.data && (
              <LoadFailed error={images.error} retry={() => images.refetch()} />
            )}
            {images.data?.pages[0]?.items.length === 0 ? (
              <NoImages filter={filter} canManage={canManage} />
            ) : (
              <Wall images={images}>
                {(asset) => (
                  <Link
                    to="/images/$image"
                    params={{ image: asset.id }}
                    search={filter}
                    onClick={() => rememberImage(client, asset)}
                    onKeyDown={moveFocus}
                    className={tileClass}
                  >
                    <Tile asset={asset} />
                  </Link>
                )}
              </Wall>
            )}
          </div>
        </div>
      </div>
      {drop.over && <DropHint />}
      <Outlet />
      {uploads.items.length > 0 && <UploadDialog uploads={uploads} initialFolder={folder ?? ""} />}
      <LeaveGuard dirty={uploads.items.length > 0} help={t("images.uploadLeaveHelp")} />
    </div>
  );
}

function NoImages({ filter, canManage }: { filter: ImageFilter; canManage: boolean }) {
  const { t } = useTranslation();
  if (filter.q || filter.folder !== undefined) {
    return (
      <Notice title={t("images.emptySearch")} help={t("images.emptySearchHelp")}>
        <Link
          to="/images"
          search={{ archived: filter.archived }}
          className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink font-medium underline underline-offset-4"
        >
          {t("images.clearFilters")}
        </Link>
      </Notice>
    );
  }
  if (filter.archived) {
    return <Notice title={t("images.emptyArchived")} help={t("images.emptyArchivedHelp")} />;
  }
  return (
    <>
      <Frames empty />
      <Notice
        title={t("images.empty")}
        help={t(canManage ? "images.emptyHelp" : "images.emptyReadHelp")}
      />
    </>
  );
}

/** Lines an empty state up with the wall instead of indenting it a second time. */
function Notice(props: Parameters<typeof Empty>[0]) {
  return (
    <div className="-mx-5 lg:-mx-8">
      <Empty {...props} />
    </div>
  );
}
