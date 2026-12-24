import type { MediaAsset } from "@pakshi/staff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Archive, ArchiveRestore, Download, ExternalLink, Trash2 } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, can, describeError } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { formatBytes } from "../format.ts";
import { useSession } from "../session.ts";
import {
  downloadUrl,
  imageQuery,
  imageUrl,
  isImage,
  refreshImages,
  rememberImage,
} from "./data.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { FolderField } from "./folder-field.tsx";
import { cleanFolder, folderLabel } from "./folders.ts";
import { FileIcon, Photo } from "./photo.tsx";

export function ImageDialog() {
  const { t } = useTranslation();
  const { file: id } = useParams({ from: "/files/$file" });
  const image = useQuery(imageQuery(id));
  const navigate = useNavigate({ from: "/files/$file" });

  function close(ignoreBlocker = false) {
    navigate({ to: "/files", search: (previous) => previous, ignoreBlocker }).catch(reportError);
  }

  return (
    <Dialog
      open
      size={image.data ? "wide" : "medium"}
      onClose={() => close()}
      title={image.data?.name ?? t("images.details")}
    >
      {image.data ? (
        <Details key={id} asset={image.data} onClose={close} />
      ) : (
        <>
          <div className="-mx-5 lg:-mx-8">
            {image.isPending && <Loading rows={3} />}
            {image.isError && <LoadFailed error={image.error} retry={() => image.refetch()} />}
            {image.data === null && (
              <Empty title={t("images.missing")} help={t("images.missingHelp")} />
            )}
          </div>
          <DialogActions>
            <Button onClick={() => close()}>{t("common.close")}</Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}

type Text = Pick<MediaAsset, "alt" | "folder">;

interface DetailsProps {
  asset: MediaAsset;
  onClose: (ignoreBlocker?: boolean) => void;
}

function Details({ asset, onClose }: DetailsProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = useSession();
  const canManage = can(session, "media.manage");
  const [deleting, setDeleting] = useState(false);
  const [base, setBase] = useState(asset);
  const [edits, setEdits] = useState<Partial<Text>>({});
  /** What a colleague changed since these details were opened. */
  const [theirs, setTheirs] = useState<Partial<Text>>();

  const alt = edits.alt ?? base.alt;
  const folder = edits.folder ?? base.folder;
  const text: Text = { alt: alt.trim(), folder: cleanFolder(folder) };
  const dirty = text.alt !== base.alt || text.folder !== base.folder;

  async function accept(next: MediaAsset) {
    rememberImage(client, next);
    await refreshImages(client);
  }

  const restore = useMutation({
    mutationFn: ({ id, version, alt, folder }: MediaAsset) =>
      api.media("update", { id, version, alt, folder, archived: false }),
    onSuccess: async (result) => {
      if (result.status === "conflict") {
        toasts.add({ type: "error", title: t("images.superseded") });
        return refreshImages(client);
      }
      toasts.add({ title: t("images.restored") });
      return accept(result.file);
    },
    onError: fail,
  });

  const update = useMutation({
    mutationFn: (archived: boolean) =>
      api.media("update", { ...text, id: base.id, version: base.version, archived }),
    onSuccess: async (result) => {
      if (result.status === "conflict") return compare();
      const saved = result.file;
      if (saved.archived && !base.archived) {
        const toast = toasts.add({
          title: t("images.archivedToast"),
          actionProps: {
            children: t("common.undo"),
            onClick: () => {
              restore.mutate(saved);
              toasts.close(toast);
            },
          },
        });
      } else {
        toasts.add({
          title: t(saved.archived === base.archived ? "images.saved" : "images.restored"),
        });
      }
      onClose(true);
      return accept(saved);
    },
    onError: fail,
  });

  function fail(error: Error) {
    toasts.add({
      type: "error",
      title: t("images.saveFailed"),
      description: describeError(t, error),
    });
  }

  /** Keeps what was typed here and shows the colleague's text beside it. */
  async function compare() {
    const latest = await client.query({ ...imageQuery(base.id), staleTime: 0 });
    if (!latest) return;
    setTheirs({
      ...(latest.alt !== base.alt && { alt: latest.alt }),
      ...(latest.folder !== base.folder && { folder: latest.folder }),
    });
    setBase(latest);
  }

  function noteFor(name: keyof Text) {
    const value = theirs?.[name];
    if (value === undefined || edits[name] === undefined) return undefined;
    return value ? t("images.theirs", { value }) : t("images.theirsBlank");
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    update.mutate(base.archived);
  }

  return (
    <form
      onSubmit={submit}
      className="mt-4 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-[minmax(0,1fr)_19rem]"
    >
      <div className="bg-mist grid min-h-48 place-items-center overflow-hidden rounded-lg md:min-h-96">
        <Preview asset={base} />
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        {theirs && <Alert>{t("images.superseded")}</Alert>}
        {base.archived && (
          <p className="bg-mist rounded-lg px-3.5 py-2.5 text-pretty">{t("images.archivedHelp")}</p>
        )}
        {canManage ? (
          <>
            {isImage(base) && (
              <Field label={t("images.alt")} help={noteFor("alt") ?? t("images.altHelp")}>
                {(control) => (
                  <textarea
                    {...control}
                    dir="auto"
                    rows={3}
                    maxLength={2000}
                    value={alt}
                    onChange={({ target }) => setEdits({ ...edits, alt: target.value })}
                    className={`${controlClass} field-sizing-content h-auto max-h-48 min-h-20 py-2 lg:h-auto`}
                  />
                )}
              </Field>
            )}
            <FolderField
              value={folder}
              note={noteFor("folder")}
              onChange={(next) => setEdits({ ...edits, folder: next })}
            />
          </>
        ) : (
          <dl className="grid gap-4">
            {isImage(base) && <Fact label={t("images.alt")}>{base.alt || t("images.noAlt")}</Fact>}
            <Fact label={t("images.folder")}>
              {base.folder ? folderLabel(base.folder) : t("images.noFolder")}
            </Fact>
          </dl>
        )}
        {base.private && <p className="text-pretty">{t("images.privateHelp")}</p>}
        <File asset={base} />
        {can(session, "media.delete") && (
          <div>
            <Button icon={<Trash2 aria-hidden />} onClick={() => setDeleting(true)}>
              {t("images.delete.action")}
            </Button>
          </div>
        )}
        <div className="mt-auto">
          <DialogActions>
            {canManage && (
              <div className="grid sm:mr-auto">
                <Button
                  variant="quiet"
                  disabled={update.isPending}
                  icon={base.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  onClick={() => update.mutate(!base.archived)}
                >
                  {t(base.archived ? "images.restore" : "images.archive")}
                </Button>
              </div>
            )}
            <Button onClick={() => onClose()}>{t("common.close")}</Button>
            {canManage && (
              <Button
                type="submit"
                variant="primary"
                disabled={!dirty}
                pending={update.isPending && update.variables === base.archived}
              >
                {t("images.save")}
              </Button>
            )}
          </DialogActions>
        </div>
      </div>
      <LeaveGuard dirty={dirty} help={t("images.leaveHelp")} />
      {deleting && (
        <DeleteDialog
          asset={base}
          onDeleted={() => onClose(true)}
          onClose={() => setDeleting(false)}
        />
      )}
    </form>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 wrap-anywhere">{children}</dd>
    </div>
  );
}

const largeClass = "h-auto max-h-[40dvh] w-auto max-w-full object-contain md:max-h-[68dvh]";

function Preview({ asset }: { asset: MediaAsset }) {
  const { t } = useTranslation();
  const { id, type, name, alt } = asset;
  const source = imageUrl(id, "original");
  if (isImage(asset))
    return (
      <Photo
        image={asset}
        alt={alt}
        sizes="(min-width: 48rem) 40rem, 100vw"
        className={largeClass}
      />
    );
  if (type.startsWith("audio/"))
    // oxlint-disable-next-line jsx-a11y/media-has-caption -- Staff check a file here that has no captions of its own.
    return <audio controls preload="metadata" src={source} aria-label={name} className="w-4/5" />;
  if (type.startsWith("video/"))
    return (
      // oxlint-disable-next-line jsx-a11y/media-has-caption -- Staff check a file here that has no captions of its own.
      <video controls preload="metadata" src={source} aria-label={name} className={largeClass} />
    );
  return (
    <div className="text-muted grid justify-items-center gap-4">
      <FileIcon type={type} className="size-14" />
      {type === "application/pdf" && (
        <a href={source} target="_blank" rel="noreferrer" className={buttonClass({})}>
          {t("images.open")}
          <ExternalLink aria-hidden />
        </a>
      )}
    </div>
  );
}

/** Describes the file as it was uploaded, which only staff can download. */
function File({ asset }: { asset: MediaAsset }) {
  const { t } = useTranslation();
  const { locale, timeZone } = useClock();
  const { id, width, height, bytes, type, createdAt } = asset;
  const size = (pixels: number) => pixels.toLocaleString(locale);
  return (
    <div className="border-line text-muted flex items-center gap-3 border-t pt-4">
      <div className="min-w-0 flex-1 tabular-nums">
        {width && height && (
          <p>{t("images.dimensions", { width: size(width), height: size(height) })}</p>
        )}
        <p>
          {type.replace(/^.*\//u, "").toUpperCase()}, {formatBytes(bytes, locale)}
        </p>
        <p>
          {t("images.added", {
            date: new Date(createdAt).toLocaleDateString(locale, { dateStyle: "medium", timeZone }),
          })}
        </p>
      </div>
      <a
        href={downloadUrl(id)}
        download
        aria-label={t("images.download")}
        title={t("images.download")}
        className={buttonClass({ variant: "quiet", iconOnly: true })}
      >
        <Download aria-hidden />
      </a>
    </div>
  );
}
