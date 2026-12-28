import {
  DataTable,
  FormDialog,
  MediaField,
  Page,
  toast,
  useCursorPages,
  useForm,
  useFormat,
  type Action,
  type ListView,
  type Medium as Uploaded,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Trash2, Upload } from "lucide-react";
import { useState } from "react";

import { api, type Question } from "../api.ts";
import { formatBytes } from "../format/bytes.ts";
import { useWords } from "../i18n/words.ts";
import { toAddress, toView } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useClock } from "../shell/site.ts";
import { inGroups, mediaQuery, refreshMedia, shown, uploadFile, type Medium } from "./data.ts";
import { useMayChangeMedia } from "./may-change.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/media/");
const pageSize = 48;

type Asked = Question<"media.list">;
interface List extends SavedView {
  readonly show: Asked["show"];
}

const kinds = ["picture", "recording", "document"] as const;
function kindIn({ filters: { kind } }: ListView) {
  const chosen = kind && "choices" in kind ? kind.choices[0] : undefined;
  return kinds.find((one) => one === chosen) ?? "all";
}

function orderOf(sort: ListView["sort"]): Asked["orderBy"] {
  if (sort?.by === "size") return sort.isDescending ? "largest" : "smallest";
  return !sort || sort.isDescending ? "newest" : "oldest";
}

/** Every picture and file of the website, which stay until somebody deletes them. */
export function LibraryPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { number } = useFormat();
  const { locale } = useClock();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const client = useQueryClient();
  const canChange = useMayChangeMedia();
  const [isAdding, setIsAdding] = useState(false);
  const lists: readonly List[] = [
    { id: "all", name: text.all, show: "all", view: {} },
    {
      id: "unused",
      name: text.unused,
      show: "unused",
      view: { sort: { by: "size", isDescending: true } },
      empty: { title: text.unusedNone, text: text.unusedNoneWhy },
    },
    {
      id: "undescribed",
      name: text.undescribed,
      show: "undescribed",
      view: {},
      empty: { title: text.undescribedNone, text: text.undescribedNoneWhy },
    },
  ];
  const address = route.useSearch();
  const list = lists.find(({ id }) => id === address.list) ?? lists[0];
  const view = { ...toView(address, "all"), sort: address.sort ?? list?.view.sort ?? null };
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...mediaQuery({
      search: view.search.trim() || null,
      kind: kindIn(view),
      show: list?.show ?? "all",
      orderBy: orderOf(view.sort),
      limit: pageSize,
      cursor,
    }),
    placeholderData: keepPreviousData,
  });
  const { items: rows, size, nextCursor } = query.data ?? {};
  const add: Action = {
    label: text.add,
    icon: <Upload aria-hidden />,
    onAction: () => setIsAdding(true),
  };
  return (
    <Page
      title={names.media}
      facts={size && text.takes(number(size.files), size.files, formatBytes(size.bytes, locale))}
      {...(canChange && { mainAction: add })}
    >
      <DataTable<Medium>
        label={names.media}
        rows={rows}
        title={{
          name: "added",
          label: text.added,
          isSortable: true,
          textOf: ({ name }) => name,
          linkTo: ({ id }) => <Link to="/media/$id" params={{ id }} />,
        }}
        columns={[{ name: "size", label: text.size, isSortable: true, cell: () => null }]}
        tile={{
          medium: shown,
          detail: ({ bytes, width, height }) =>
            [width > 0 && text.facts(width, height), formatBytes(bytes, locale)]
              .filter(Boolean)
              .join(", "),
        }}
        filters={[
          {
            name: "kind",
            label: text.kind,
            kind: "choice",
            takesOne: true,
            choices: kinds.map((value) => ({ value, label: text.kinds[value] })),
          },
        ]}
        search={text.search}
        view={view}
        onView={(next) => {
          whileHere(() =>
            navigate({ to: "/media", search: toAddress(next), replace: true, resetScroll: false }),
          );
        }}
        views={lists}
        pages={pages(nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        {...(canChange &&
          list?.show === "unused" && {
            bulkActions: ({ selection, count, clear }) => [
              {
                label: text.delete,
                icon: <Trash2 aria-hidden />,
                onAction: async () => {
                  if (selection.kind !== "rows") return;
                  await inGroups(selection.ids, (ids) => api.call("media.delete", { ids }));
                  clear();
                  toast.success(text.isDeleted(count));
                  await refreshMedia(client);
                },
                asks: {
                  kind: "delete",
                  question: text.deleteSome(count),
                  consequence: `${text.deleteWhy(count)} ${text.deleteVersions}`,
                  confirm: text.deleteConfirm,
                },
              },
            ],
          })}
        empty={{ title: text.none, text: text.noneWhy, ...(canChange && { action: add }) }}
      />
      {isAdding && <AddDialog onClose={() => setIsAdding(false)} />}
    </Page>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const form = useForm<{ files: readonly Uploaded[] }>({
    saved: { files: [] },
    required: ["files"],
    save: async ({ files }) => {
      await inGroups(
        files.map(({ id }) => id),
        (ids) => api.call("media.add", { ids }),
      );
      toast.success(text.isAdded(files.length));
      onClose();
      await refreshMedia(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.add}
      submit={text.addSome(form.values.files.length)}
    >
      <MediaField
        label={text.addFiles}
        upload={uploadFile}
        max={Infinity}
        {...form.field("files")}
      />
    </FormDialog>
  );
}
