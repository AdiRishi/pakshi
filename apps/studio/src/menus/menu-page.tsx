import { menuLabelFor, menuTextFor } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  ActionMenu,
  Button,
  Empty,
  Form,
  Loaded,
  Mark,
  Notice,
  PageTabs,
  SelectField,
  SortableList,
  toast,
  useForm,
  useLatest,
  useFormat,
  type Action,
  type Found,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link as RouterLink } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { api, ask } from "../api.ts";
import { valueOfPage } from "../content/find-pages.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import {
  movedBelow,
  movedOut,
  parentFor,
  withBack,
  withEntry,
  withNew,
  type Entry,
  type Link,
  type Menu,
  type Menus,
  type Pages,
} from "./entries.ts";
import { EntryDialog } from "./entry-dialog.tsx";
import { words } from "./words.ts";

const menusQuery = () => ask("menus.list", {});

export function FirstMenu() {
  const [first] = useSite().menus;
  return first ? <OneMenu key={first.name} name={first.name} /> : <NotFound />;
}

export function MenuPage() {
  const { name } = getRouteApi("/studio/menus/$name").useParams();
  return <OneMenu key={name} name={name} />;
}

function OneMenu({ name }: { name: string }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const can = useCan();
  const client = useQueryClient();
  const { menus } = useSite();
  const { language } = getRouteApi("/studio/menus").useSearch();
  const known = menus.find((one) => one.name === name);
  const query = useQuery({ ...menusQuery(), enabled: known !== undefined });
  if (!known) return <NotFound />;
  const menu = query.data?.menus.find((one) => one.name === name);
  const { changed = null, hasDefault = false } = menu ?? {};
  const mayChange = can("website.publish");
  const reset: Action = {
    label: text.reset,
    onAction: async () => {
      await api.call("menus.reset", { name, revision: changed?.revision ?? null });
      await client.invalidateQueries({ queryKey: menusQuery().queryKey });
      toast.success(text.resetDone);
    },
    asks: {
      kind: "publish",
      question: text.resetTitle,
      consequence: text.resetWhy,
      confirm: text.reset,
    },
  };
  const when = (at: number, by: string | null) =>
    by === null ? text.changedAt(momentInside(at)) : text.changedBy(momentInside(at), by);
  return (
    <Page
      title={known.label}
      facts={
        menu && (changed ? when(changed.at, changed.by) : hasDefault ? text.asSite : undefined)
      }
      more={mayChange && changed && hasDefault ? [[reset]] : []}
      tabs={
        menus.length > 1 && (
          <PageTabs
            label={text.menus}
            links={menus.map((one, at) => ({
              label: one.label,
              link:
                at === 0 ? (
                  <RouterLink to="/menus" search={{ language }} activeOptions={{ exact: true }} />
                ) : (
                  <RouterLink to="/menus/$name" params={{ name: one.name }} search={{ language }} />
                ),
            }))}
          />
        )
      }
      saving={{
        submit: text.publish,
        done: text.published,
        needsPerson: { kind: "publish", consequence: text.publishWhy },
      }}
    >
      <Loaded from={query}>
        {(menusNow) => menu && <Entries menu={menu} pages={menusNow.pages} mayChange={mayChange} />}
      </Loaded>
    </Page>
  );
}

interface EntriesProps {
  menu: Menu;
  pages: Menus["pages"];
  mayChange: boolean;
}

type Open =
  | { readonly kind: "change"; readonly link: Link; readonly canBeHeading: boolean }
  | { readonly kind: "add"; readonly below: Entry | undefined };

function Entries({ menu: { name, entries: saved, changed }, pages, mayChange }: EntriesProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { languages } = useSite();
  const [first] = languages;
  const languageName = useSiteLanguageName();
  const root = getRouteApi("/studio/menus");
  const asked = root.useSearch().language;
  const navigate = root.useNavigate();
  const language = languages.find((one) => one === asked) ?? first;
  const [open, setOpen] = useState<Open>();
  const movedId = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);
  // Studio learns the rest about these when the menu is saved.
  const [picked, setPicked] = useState<ReadonlyMap<string, Found>>(new Map());
  const known: Pages = new Map(pages.map((page) => [valueOfPage(page), page]));
  const revision = changed?.revision ?? null;

  const form = useForm<{ entries: readonly Entry[] }>({
    saved: { entries: saved },
    save: async ({ entries }) => {
      try {
        await api.call("menus.save", { name, revision, entries });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        await client.query({ ...menusQuery(), staleTime: 0 });
        return { problem: text.clash };
      }
      await client.invalidateQueries({ queryKey: menusQuery().queryKey });
      return undefined;
    },
  });
  const { value: entries, onChange, onTakeTheirs } = form.field("entries");

  const pageTitle = ({ to }: Link) => {
    if (!to || !("id" in to)) return undefined;
    const value = valueOfPage(to);
    return known.get(value)?.title || picked.get(value)?.label;
  };
  const nameOf = (link: Link) => {
    const page = link.to && "id" in link.to ? known.get(valueOfPage(link.to)) : undefined;
    return (
      menuLabelFor({ label: link.label, title: page?.titles[language] }, language, first) ??
      page?.titles[first] ??
      pageTitle(link) ??
      text.untitled
    );
  };

  const move = (link: Link, moved: readonly Entry[]) => {
    movedId.current = link.id;
    onChange(moved);
  };
  // It stands somewhere else now, and the button that somebody pressed went with its old place.
  useEffect(() => {
    if (movedId.current === undefined) return;
    const row = `[data-entry="${CSS.escape(movedId.current)}"]`;
    movedId.current = undefined;
    list.current?.querySelector<HTMLElement>(`${row} button`)?.focus();
  }, [entries]);

  // The message can still be open after other changes, and those stay.
  const putBack = useLatest((id: string, before: readonly Entry[]) =>
    onChange(withBack(entries, before, id)),
  );
  function remove(link: Link) {
    onChange(withEntry(entries, link.id, null));
    toast.success(text.removed(nameOf(link)), {
      action: { label: text.undo, onAction: () => putBack.read()(link.id, entries) },
    });
  }

  /** To the page itself, which is where somebody puts it online or translates it. */
  const linkToPage = ({ to }: Link) => {
    const page = to && "id" in to ? known.get(valueOfPage(to)) : undefined;
    if (!page || page.isDeleted) return [];
    const beside = Object.keys(page.paths).find((one) => one !== language);
    const { collection, id } = page;
    return [
      {
        label: text.openPage,
        link: (
          <RouterLink
            to="/content/$collection/$id"
            params={{ collection, id }}
            search={{ language, ...(page.paths[language] === undefined && { beside }) }}
          />
        ),
      },
    ];
  };

  const actionsFor = (link: Link, entry: Entry | undefined) => {
    const parent = entry && parentFor(entries, link);
    return [
      [
        {
          label: text.change,
          onAction: () => setOpen({ kind: "change", link, canBeHeading: entry !== undefined }),
        },
        ...(entry
          ? [
              {
                label: text.addBelow(nameOf(link)),
                onAction: () => setOpen({ kind: "add", below: entry }),
              },
            ]
          : []),
        ...linkToPage(link),
      ],
      [
        ...(parent
          ? [
              {
                label: text.moveBelow(nameOf(parent)),
                onAction: () => move(link, movedBelow(entries, link, parent)),
              },
            ]
          : []),
        ...(entry
          ? []
          : [{ label: text.moveOut, onAction: () => move(link, movedOut(entries, link)) }]),
      ],
      [{ label: text.remove, onAction: () => remove(link) }],
    ];
  };
  const row = (link: Link, entry?: Entry) => (
    <Row
      link={link}
      name={nameOf(link)}
      language={language}
      pages={known}
      isPicked={link.to !== null && "id" in link.to && !known.has(valueOfPage(link.to))}
      below={entry?.items.length ?? 0}
      {...(mayChange && {
        menu: (
          <ActionMenu
            variant="quiet"
            label={text.actionsFor(nameOf(link))}
            groups={actionsFor(link, entry)}
          />
        ),
      })}
    />
  );

  const chooser = languages.length > 1 && (
    <div className="max-w-60">
      <SelectField
        label={text.seenIn}
        choices={languages.map((value) => ({ value, label: languageName(value) }))}
        value={language}
        onChange={(value) => {
          // Nothing that somebody has typed goes with it.
          navigate({
            to: ".",
            search: { language: value ?? undefined },
            replace: true,
            ignoreBlocker: true,
          }).catch(reportError);
        }}
      />
    </div>
  );
  if (!mayChange) {
    return (
      <div className="grid max-w-3xl gap-5">
        {chooser}
        <ul className="border-border divide-border divide-y border-y">
          {entries.map((entry) => (
            <li key={entry.id} className="py-2">
              {row(entry, entry)}
              {entry.items.length > 0 && (
                <ul className="ms-6 mt-2 grid gap-2">
                  {entry.items.map((item) => (
                    <li key={item.id}>{row(item)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div ref={list} className="grid max-w-3xl gap-5">
      {onTakeTheirs && (
        <Notice
          tone="waiting"
          title={text.clash}
          actions={[{ label: text.useTheirs, onAction: onTakeTheirs }]}
        >
          {text.clashWhy}
        </Notice>
      )}
      {chooser}
      <Form form={form}>
        {entries.length > 0 ? (
          <SortableList
            label={text.menus}
            items={entries}
            valueOf={({ id }) => id}
            labelOf={nameOf}
            onOrder={onChange}
          >
            {(entry) => (
              <>
                {row(entry, entry)}
                {entry.items.length > 0 && (
                  <div className="mt-1.5 [&>ul]:border-b-0 [&>ul>li:last-child]:border-b-0">
                    <SortableList
                      label={text.below(nameOf(entry))}
                      items={entry.items}
                      valueOf={({ id }) => id}
                      labelOf={nameOf}
                      onOrder={(items) =>
                        onChange(
                          entries.map((one) => (one.id === entry.id ? { ...one, items } : one)),
                        )
                      }
                    >
                      {(item) => row(item)}
                    </SortableList>
                  </div>
                )}
              </>
            )}
          </SortableList>
        ) : (
          <Empty title={text.none}>{text.noneWhy}</Empty>
        )}
        <div>
          <Button
            label={text.add}
            icon={<Plus aria-hidden />}
            onAction={() => setOpen({ kind: "add", below: undefined })}
          />
        </div>
        {entries.length > 1 && <p className="text-muted-foreground">{text.howToMoveBelow}</p>}
      </Form>
      {open && (
        <EntryDialog
          title={
            open.kind === "change"
              ? text.changeTitle(nameOf(open.link))
              : open.below
                ? text.addBelow(nameOf(open.below))
                : text.add
          }
          entry={open.kind === "change" ? open.link : undefined}
          pageTitle={open.kind === "change" ? pageTitle(open.link) : undefined}
          canBeHeading={open.kind === "change" ? open.canBeHeading : !open.below}
          onDone={(link, page) => {
            if (page) setPicked((now) => new Map(now).set(page.value, page));
            onChange(
              open.kind === "change"
                ? withEntry(entries, link.id, link)
                : withNew(entries, link, open.below?.id),
            );
            setOpen(undefined);
          }}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

interface RowProps {
  link: Link;
  name: string;
  /** The one in which somebody looks at the menu. */
  language: string;
  pages: Pages;
  /** Somebody has chosen the page just now, so nothing else is known about it yet. */
  isPicked: boolean;
  /** How many are below it. */
  below: number;
  menu?: ReactNode;
}

/** What it says, where it leads, and why visitors don't see it as it is here. */
function Row({ link, name, language, pages, isPicked, below, menu }: RowProps) {
  const text = useWords(words);
  const { languages } = useSite();
  const [first] = languages;
  const languageName = useSiteLanguageName();
  const { to, label } = link;
  const page = to && "id" in to ? pages.get(valueOfPage(to)) : undefined;
  const online = page ? languages.filter((language) => page.paths[language] !== undefined) : [];
  const isHidden = page !== undefined && !online.length;
  const shownIn = page ? online : languages;
  const unwritten = languages.filter(
    (one) => one !== first && shownIn.includes(one) && !(label ? label[one] : page?.titles[one]),
  );
  const target = () => {
    if (!to) return text.heading;
    if ("address" in to)
      return menuTextFor(to.address, language, first)?.replaceAll("$language", language);
    if (!page || isHidden) return page?.title === name ? undefined : page?.title;
    return page.paths[language] ?? text.leftOutIn(languageName(language));
  };
  const offlineIn = page && !isHidden ? languages.filter((one) => !online.includes(one)) : [];
  const why = [
    page?.isDeleted ? text.isDeletedWhy : isHidden && text.isOfflineWhy,
    page && page.paths[language] === undefined && below > 0 && text.belowHidden,
    !to && !below && text.nothingBelow,
  ].filter(Boolean);
  return (
    <div data-entry={link.id} className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="font-semibold wrap-anywhere">{name}</span>
          {isHidden && (
            <Mark tone="waiting">{page.isDeleted ? text.isDeleted : text.isOffline}</Mark>
          )}
          {offlineIn.length > 0 && (
            <Mark tone="waiting">{text.offlineIn(offlineIn.map(languageName))}</Mark>
          )}
          {!isPicked && unwritten.length > 0 && (
            <Mark tone="waiting">{text.unwritten(unwritten.map(languageName))}</Mark>
          )}
        </div>
        <p className="text-muted-foreground wrap-anywhere">{target()}</p>
        {why.length > 0 && <p className="text-muted-foreground text-pretty">{why.join(" ")}</p>}
      </div>
      {menu}
    </div>
  );
}
