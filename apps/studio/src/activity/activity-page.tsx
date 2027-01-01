import { epochMillis } from "@repo/definition/time";
import {
  Button,
  DataTable,
  Mark,
  Notice,
  Page,
  SidePanel,
  TextLink,
  useCursorPages,
  useFormat,
  type Filter,
  type ListView,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { boundsOf, toAddress, toView } from "../lists/address.ts";
import { usePeriods } from "../lists/filters.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { words as ofLists } from "../lists/words.ts";
import { words as ofSettings } from "../settings/words.ts";
import { linkToThing } from "../shell/places.ts";
import { useClock, useSite, type Site } from "../shell/site.ts";
import type { ActivityAddress } from "./address.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/settings/activity");
const pageSize = 50;

type Line = Answer<"activity.list">["items"][number];
type Value = Line["changes"][number]["before"];

/** What the lines are about, and the kinds of things that the Runtime names for it. */
const abouts = {
  website: {
    kinds: ["entry", "collection", "report", "recording", "menu", "old_address", "view"],
    isHere: () => true,
  },
  files: { kinds: ["medium"], isHere: () => true },
  orders: { kinds: ["order"], isHere: ({ shop }: Site) => shop !== null },
  products: {
    kinds: ["stock", "delivery", "code", "ways_to_pay"],
    isHere: ({ shop }: Site) => shop !== null,
  },
  payments: {
    kinds: ["payment", "subscription", "payout"],
    isHere: ({ payments }: Site) => payments,
  },
  people: { kinds: ["person"], isHere: ({ accounts }: Site) => accounts !== null },
  team: { kinds: ["member", "role"], isHere: () => true },
  emails: { kinds: ["sent_email", "email", "email_logo"], isHere: () => true },
} as const satisfies Record<
  string,
  { readonly kinds: readonly string[]; readonly isHere: (site: Site) => boolean }
>;
type About = keyof typeof abouts;
const aboutNames = [
  "website",
  "files",
  "orders",
  "products",
  "payments",
  "people",
  "team",
  "emails",
] as const satisfies readonly About[];
const isAbout = (name: string): name is About => Object.hasOwn(abouts, name);

/** What the server is asked for what the address says. */
function useAsked({ q, filters = {}, thing, together }: ActivityAddress) {
  const clock = useClock();
  const { who, about, when } = filters;
  const [staff] = who && "choices" in who ? who.choices : [];
  const chosen = about && "choices" in about ? about.choices.filter(isAbout) : [];
  const [kind, ...kinds] = chosen.flatMap((name): readonly string[] => abouts[name].kinds);
  const [from, until] = when ? boundsOf(when, clock) : [];
  return {
    search: q?.trim() || null,
    ...(staff !== undefined && { staff }),
    ...(kind !== undefined && { kinds: [kind, ...kinds] as const }),
    ...(thing && { thing: { kind: thing.kind, collection: thing.collection, id: thing.id } }),
    ...(together !== undefined && { together }),
    ...(from && { from: from.getTime() }),
    ...(until && { until: until.getTime() }),
  };
}

/** Everything that staff changed, sent and downloaded, the newest first. */
export function ActivityPage() {
  const text = useWords(words);
  const { title: settings } = useWords(ofSettings);
  const { all } = useWords(ofLists);
  const { moment, number } = useFormat();
  const { past } = usePeriods();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const site = useSite();
  const address = route.useSearch();
  const { thing, together, open } = address;
  const view = toView(address, "all");
  const asked = useAsked(address);
  // One question has many pages, and each of these starts another one.
  const { cursor, pages } = useCursorPages({ ...view, id: JSON.stringify([thing, together]) });
  const query = useQuery({
    ...ask("activity.list", { ...asked, limit: pageSize, cursor }),
    placeholderData: keepPreviousData,
  });
  const { data: people = [] } = useQuery(ask("activity.people", {}));
  const lines = query.data?.items;
  const onPage = lines?.find(({ id }) => id === open);
  // The address of a line can be opened later, when it stands on another page.
  const { data: alone } = useQuery({
    ...ask("activity.list", { search: null, line: open ?? "", limit: 1, cursor: null }),
    enabled: open !== undefined && lines !== undefined && !onPage,
  });
  const line = onPage ?? alone?.items.find(({ id }) => id === open);
  const show = (next: ActivityAddress) => {
    whileHere(() => navigate({ to: "/settings/activity", search: next, replace: true }));
  };
  const filters: readonly Filter[] = [
    {
      name: "who",
      label: text.who,
      kind: "choice",
      takesOne: true,
      choices: people.map(({ id, name }) => ({ value: id, label: name })),
    },
    {
      name: "about",
      label: text.about,
      kind: "choice",
      choices: aboutNames
        .filter((name) => abouts[name].isHere(site))
        .map((value) => ({ value, label: site.names[value] ?? text.abouts[value] })),
    },
    { name: "when", label: text.when, kind: "days", presets: past },
  ];
  const only = { ...(thing && { thing }), ...(together !== undefined && { together }) };
  return (
    <Page title={text.title} back={{ label: settings, link: <Link to="/settings" /> }}>
      {(thing || together !== undefined) && (
        <Notice
          title={
            thing ? (thing.name ? text.aboutThing(thing.name) : text.aboutOne) : text.aboutMany
          }
          actions={[{ label: text.showAll, link: <Link to="/settings/activity" /> }]}
        >
          {null}
        </Notice>
      )}
      <DataTable
        label={text.title}
        rows={lines}
        title={{
          name: "says",
          label: text.what,
          textOf: ({ says, together: many }) =>
            many && many.count > 1 && !thing && together === undefined
              ? text.andOthers(says, many.count - 1, number(many.count - 1))
              : says,
          linkTo: ({ id }) => <Link to="/settings/activity" search={{ ...address, open: id }} />,
        }}
        columns={[
          {
            name: "failed",
            label: text.state,
            onPhone: "beside",
            cell: ({ hasFailed }) => hasFailed && <Mark tone="bad">{text.halfway}</Mark>,
          },
          {
            name: "changed",
            label: text.changed,
            isText: true,
            onPhone: "hidden",
            cell: ({ changes }) => [...new Set(changes.map(({ label }) => label))].join(", "),
          },
          {
            name: "by",
            label: text.who,
            onPhone: "below",
            cell: ({ by }) => by?.name ?? text.commandLine,
          },
          { name: "at", label: text.when, onPhone: "below", cell: ({ at }) => moment(at) },
        ]}
        filters={filters}
        search={text.search}
        view={view}
        onView={(next: ListView) => {
          const { list: _, ...rest } = toAddress(next);
          show({ ...rest, ...only });
        }}
        views={[{ id: "all", name: all, view: {} }]}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy }}
      />
      <LinePanel
        line={line}
        address={address}
        onClose={() => show({ ...address, open: undefined })}
      />
    </Page>
  );
}

interface LinePanelProps {
  line: Line | undefined;
  address: ActivityAddress;
  onClose: () => void;
}

/** One line, with what was there before and after, and ways to what belongs to it. */
function LinePanel({ line, address, onClose }: LinePanelProps) {
  const text = useWords(words);
  const { momentInside, number } = useFormat();
  const site = useSite();
  if (!line) return null;
  const { by, at, says, thing, together, isHidden, hasFailed, changes } = line;
  const link = thing && !thing.isGone && linkToThing(thing, site);
  const isAlone = together === null || together.count === 1;
  return (
    <SidePanel
      isWide
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={says}
      description={text.by(by?.name ?? text.commandLine, momentInside(at))}
    >
      {hasFailed && (
        <Notice tone="bad" title={text.halfway}>
          {text.halfwayWhy}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        {link && <Button label={text.open} link={<Link {...link} />} />}
        {!isAlone && address.together === undefined && (
          <Button
            label={text.onlyTogether(number(together.count))}
            link={<Link to="/settings/activity" search={{ together: together.id }} />}
          />
        )}
        {thing?.id && !address.thing && (
          <Button
            label={text.onlyThing}
            link={
              <Link
                to="/settings/activity"
                search={{
                  thing: {
                    kind: thing.kind,
                    collection: thing.collection,
                    id: thing.id,
                    name: thing.name ?? "",
                  },
                }}
              />
            }
          />
        )}
        {by && (
          <Button
            label={text.onlyPerson(by.name)}
            link={
              <Link to="/settings/activity" search={{ filters: { who: { choices: [by.id] } } }} />
            }
          />
        )}
      </div>
      {changes.length ? (
        <dl className="border-border divide-border divide-y border-y">
          {changes.map((change, at) => (
            // The same label can be there twice, such as for two sizes that are gone now.
            <Change key={`${at} ${change.label}`} {...change} />
          ))}
        </dl>
      ) : (
        !isHidden && <p className="text-muted-foreground">{text.noChanges}</p>
      )}
    </SidePanel>
  );
}

const Change = ({ label, entry, before, after, isForgotten }: Line["changes"][number]) => {
  const text = useWords(words);
  const site = useSite();
  const link = entry && linkToThing({ kind: "entry", name: null, ...entry }, site);
  return (
    <div className="grid gap-1 py-2.5">
      <dt className="font-semibold">
        {link ? <TextLink link={<Link {...link} />}>{label}</TextLink> : label}
      </dt>
      <dd className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {isForgotten ? (
          text.forgotten
        ) : (
          <>
            <Side label={text.before} value={before} />
            <Side label={text.after} value={after} />
          </>
        )}
      </dd>
    </div>
  );
};

function Side({ label, value }: { label: string; value: Value }) {
  const write = useValue();
  return (
    <div className="min-w-0">
      <span className="text-muted-foreground block">{label}</span>
      <span className="wrap-anywhere whitespace-pre-line">{write(value)}</span>
    </div>
  );
}

function useValue() {
  const text = useWords(words);
  const { yes, no } = useWords(ofLists);
  const { moment, money, number } = useFormat();
  return (value: Value) => {
    if (value === null || value === "") return text.nothing;
    if (typeof value === "boolean") return value ? yes : no;
    if (typeof value === "number") return number(value);
    if (typeof value === "string") return value;
    if ("$date" in value) return moment(epochMillis(value.$date));
    const [amount, currency] = value.$money;
    return amount === null ? text.hidden : money(amount, currency);
  };
}
