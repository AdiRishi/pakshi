import { StaffRefusal } from "@repo/staff-client";
import {
  DataTable,
  FormDialog,
  Page,
  PickField,
  RadioField,
  SelectField,
  TextField,
  TextLink,
  toast,
  useCursorPages,
  useForm,
  useFormat,
  type Action,
  type Found,
  type ListView,
  type SavedView,
  type SearchFound,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { useWords } from "../i18n/words.ts";
import { toAddress, toView } from "../lists/address.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/old-addresses");
const pageSize = 50;

type Item = Answer<"old_addresses.list">["items"][number];
type Row = Item & { readonly id: string };
interface List extends SavedView {
  readonly show: Question<"old_addresses.list">["show"];
}

const listCall = "old_addresses.list";

/** Addresses that lead on: those that somebody added, those of an import, and those that pages had. */
export function OldAddressesPage() {
  const text = useWords(words);
  const { moment } = useFormat();
  const navigate = useNavigate();
  const client = useQueryClient();
  const canAdd = useSite().collections.some(
    ({ made, can }) => (made === "content" || made === "single") && can.publish,
  );
  const [open, setOpen] = useState<{ readonly item: Item | undefined }>();
  const everything: List = { id: "staff", name: text.lists.staff, show: "staff", view: {} };
  const lists: readonly List[] = [
    everything,
    {
      id: "changed",
      name: text.lists.changed,
      show: "changed",
      view: {},
      empty: { title: text.noChange, text: text.noChangeWhy },
    },
    {
      id: "import",
      name: text.lists.import,
      show: "import",
      view: {},
      empty: { title: text.noImport, text: text.noImportWhy },
    },
  ];
  const address = route.useSearch();
  const list = lists.find(({ id }) => id === address.list) ?? everything;
  const view = toView({ list: list.id, ...(address.q && { q: address.q }) }, "staff");
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...ask(listCall, {
      show: list.show,
      search: view.search.trim() || null,
      limit: pageSize,
      cursor,
    }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => client.invalidateQueries({ queryKey: [listCall] });
  const add: Action = {
    label: text.add,
    icon: <Plus aria-hidden />,
    onAction: () => setOpen({ item: undefined }),
  };

  async function remove({ path, own }: Item) {
    if (own) await api.call("content.free_address", own);
    else await api.call("old_addresses.delete", { path });
    toast.success(text.isDeleted);
    await refresh();
  }

  return (
    <Page title={text.title} {...(canAdd && { mainAction: add })}>
      <DataTable<Row>
        label={text.title}
        rows={query.data?.items.map((item) => ({
          ...item,
          id: item.own ? JSON.stringify(item.own) : item.path,
        }))}
        title={{ name: "path", label: text.path, textOf: ({ path }) => path }}
        columns={[
          {
            name: "leadsTo",
            label: text.leadsTo,
            onPhone: "below",
            cell: ({ leadsTo }) => <Target leadsTo={leadsTo} />,
          },
          {
            name: "at",
            label: text.since,
            onPhone: "below",
            cell: ({ at, by }) => (by === null ? moment(at) : text.sinceBy(moment(at), by)),
          },
        ]}
        actionsOf={(item) =>
          item.canChange
            ? [
                item.own
                  ? []
                  : [
                      {
                        label: text.change,
                        icon: <Pencil aria-hidden />,
                        onAction: () => setOpen({ item }),
                      },
                    ],
                [
                  {
                    label: text.delete,
                    icon: <Trash2 aria-hidden />,
                    onAction: () => remove(item),
                    asks: {
                      kind: "delete",
                      question: text.deleteTitle(item.path),
                      consequence: text.deleteWhy,
                      confirm: text.delete,
                    },
                  },
                ],
              ]
            : []
        }
        search={text.search}
        view={view}
        onView={(next: ListView) => {
          navigate({ to: "/old-addresses", search: toAddress(next), replace: true }).catch(
            reportError,
          );
        }}
        views={lists}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy, ...(canAdd && { action: add }) }}
      />
      {open && (
        <AddressDialog item={open.item} onSaved={refresh} onClose={() => setOpen(undefined)} />
      )}
    </Page>
  );
}

function Target({ leadsTo }: Pick<Item, "leadsTo">) {
  const text = useWords(words);
  if (!leadsTo) return text.isGone;
  if ("address" in leadsTo) {
    const { address } = leadsTo;
    // One of the site opens on the site, and not here.
    return address.startsWith("/") ? (
      address
    ) : (
      <TextLink link={<Anchor href={address} target="_blank" />}>{address}</TextLink>
    );
  }
  const { collection, id, title, path } = leadsTo;
  const name = title || text.untitled;
  return (
    <TextLink link={<Link to="/content/$collection/$id" params={{ collection, id }} />}>
      {path === null ? text.offline(name) : name}
    </TextLink>
  );
}

/** What a chosen page is called in the field, and which one it is. */
const pageOf = (value: string) => {
  const [collection = "", ...id] = value.split(" ");
  return { collection, id: id.join(" ") };
};
const findPages: SearchFound = async (search, { signal, page }) => {
  const found = await api.call("pages.find", { search: search.trim() || null, page }, { signal });
  return {
    items: found.items.map(({ collection, id, title, label }) => ({
      value: `${collection} ${id}`,
      label: title,
      ...(label !== title && { hint: label }),
    })),
    hasMore: found.hasMore,
  };
};

interface Values {
  path: string;
  kind: "page" | "address";
  page: Found | null;
  language: string;
  address: string;
}

interface AddressDialogProps {
  item: Item | undefined;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

function AddressDialog({ item, onSaved, onClose }: AddressDialogProps) {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const now = item?.leadsTo;
  const form = useForm<Values>({
    saved: {
      path: item?.path ?? "",
      kind: now && "address" in now ? "address" : "page",
      page:
        now && "id" in now
          ? { value: `${now.collection} ${now.id}`, label: now.title || text.untitled }
          : null,
      language: now && "id" in now ? now.language : languages[0],
      address: now && "address" in now ? now.address : "",
    },
    required: ["path"],
    save: async ({ path, kind, page, language, address }) => {
      const missing = { mistakes: { [kind]: text.required } };
      if (kind === "page" ? !page : !address.trim()) return missing;
      const to =
        kind === "page" && page ? { ...pageOf(page.value), language } : { address: address.trim() };
      try {
        await api.call("old_addresses.save", { path, was: item?.path ?? null, to });
      } catch (error) {
        const [field] = error instanceof StaffRefusal ? error.fields : [];
        if (!(error instanceof StaffRefusal) || !field) throw error;
        return { mistakes: { [field === "path" ? "path" : kind]: error.message } };
      }
      toast.success(text.saved);
      onClose();
      await onSaved();
    },
  });
  const { kind } = form.values;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={item ? text.change : text.add}
      submit={text.save}
      needsPerson={{ kind: "publish", consequence: text.wins }}
    >
      <TextField {...form.field("path")} label={text.path} hint={text.pathHint} />
      <RadioField
        label={text.kind}
        choices={(["page", "address"] as const).map((value) => ({
          value,
          label: text.kinds[value],
        }))}
        value={kind}
        onChange={(next) => form.change("kind", next === "address" ? "address" : "page")}
      />
      {kind === "page" ? (
        <>
          <PickField
            {...form.field("page")}
            label={text.page}
            search={findPages}
            placeholder={text.findPage}
          />
          {languages.length > 1 && (
            <SelectField
              label={text.language}
              choices={languages.map((value) => ({ value, label: languageName(value) }))}
              value={form.values.language}
              onChange={(next) => form.change("language", next ?? languages[0])}
            />
          )}
        </>
      ) : (
        <TextField {...form.field("address")} label={text.address} hint={text.addressHint} />
      )}
    </FormDialog>
  );
}
