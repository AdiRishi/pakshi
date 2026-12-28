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
import { getRouteApi, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Trash2, Upload } from "lucide-react";
import { useState } from "react";

import { api, type Question } from "../api.ts";
import { formatBytes } from "../format/bytes.ts";
import { useWords } from "../i18n/words.ts";
import { toAddress, toView } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { inGroups, mediaQuery, refreshMedia, shown, uploadFile, type Medium } from "./data.ts";
import { useMayChangeMedia } from "./may-change.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/media/");
const pageSize = 48;

type Asked = Question<"media.list">;
interface List extends SavedView {
  readonly show: Asked["show"];
  readonly kind?: Asked["kind"];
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
  const { languages } = useSite();
  const [isAdding, setIsAdding] = useState(false);
  const lists: readonly List[] = [
    { id: "all", name: text.all, show: "all", view: {} },
    ...kinds.map((kind) => ({
      id: kind,
      name: text.kinds[kind],
      show: "all" as const,
      kind,
      view: {},
      empty: { title: text.kindNone },
    })),
    {
      id: "undescribed",
      name: text.undescribed,
      show: "undescribed",
      view: {},
      empty: { title: text.undescribedNone, text: text.undescribedNoneWhy },
    },
    {
      id: "unused",
      name: text.unused,
      show: "unused",
      view: { sort: { by: "size", isDescending: true } },
      empty: { title: text.unusedNone, text: text.unusedNoneWhy },
    },
  ];
  const address = route.useSearch();
  const list = lists.find(({ id }) => id === address.list) ?? lists[0];
  const shows = list?.show ?? "all";
  const view = {
    ...toView(address, "all"),
    // The other lists have a kind of their own, or show them all.
    ...(shows !== "unused" && { filters: {} }),
    sort: address.sort ?? list?.view.sort ?? null,
  };
  const start = useLocation({ select: ({ state }) => state.cursors });
  const { cursor, pages } = useCursorPages(view, {
    start,
    onGo: (cursors) =>
      whileHere(() =>
        navigate({
          to: "/media",
          search: true,
          state: { cursors },
          replace: true,
          resetScroll: false,
        }),
      ),
  });
  const asked = {
    search: view.search.trim() || null,
    kind: list?.kind ?? kindIn(view),
    show: shows,
  };
  const query = useQuery({
    ...mediaQuery({
      ...asked,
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
          linkTo: ({ id }) => <Link to="/media/$id" params={{ id }} state={{ isFromList: true }} />,
        }}
        columns={[{ name: "size", label: text.size, isSortable: true, cell: () => null }]}
        tile={{
          medium: shown,
          detail: ({ bytes, width, height, alt, isUsed }) => {
            const weight = formatBytes(bytes, locale);
            if (!isUsed) return `${text.isUnused}, ${weight}`;
            if (width > 0 && languages.some((one) => !alt[one]))
              return <span className="text-warning">{`${text.lacksWords}, ${weight}`}</span>;
            return width > 0 ? `${text.facts(width, height)}, ${weight}` : weight;
          },
        }}
        filters={
          shows === "unused"
            ? [
                {
                  name: "kind",
                  label: text.kind,
                  kind: "choice",
                  takesOne: true,
                  choices: kinds.map((value) => ({ value, label: text.kinds[value] })),
                },
              ]
            : []
        }
        chosenIn={JSON.stringify(asked)}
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
          shows === "unused" && {
            bulkActions: ({ selection, count, clear }) => [
              {
                label: text.delete,
                icon: <Trash2 aria-hidden />,
                onAction: async () => {
                  if (selection.kind !== "rows") return;
                  try {
                    await inGroups(selection.ids, (ids) => api.call("media.delete", { ids }));
                  } finally {
                    await refreshMedia(client);
                  }
                  clear();
                  toast.success(text.isDeleted(count));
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
      try {
        await inGroups(
          files.map(({ id }) => id),
          (ids) => api.call("media.add", { ids }),
        );
      } finally {
        await refreshMedia(client);
      }
      toast.success(text.isAdded(files.length));
      onClose();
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
        hint={text.addWhy}
        upload={uploadFile}
        max={Infinity}
        {...form.field("files")}
      />
    </FormDialog>
  );
}
