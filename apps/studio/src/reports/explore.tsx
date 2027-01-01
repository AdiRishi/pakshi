import { addDays, daysBetween, firstOfMonth } from "@repo/definition/time";
import { StaffRefusal } from "@repo/staff-client";
import {
  askToLeave,
  Bars,
  Button,
  DateRangeField,
  Empty,
  Form,
  Loaded,
  Notice,
  SelectField,
  TextField,
  toast,
  useFormat,
  useForm,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useMoney } from "../money/names.ts";
import { useMe } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { type Card, counts, EditReport, type Query, titleOf, dimension } from "./event-report.tsx";
import { words } from "./explore-words.ts";
import { NumbersTable } from "./numbers-table.tsx";
import { useRefresh, zoneName } from "./refresh.tsx";
import { words as traffic } from "./visit-words.ts";

type Catalogue = Answer<"visits.dashboards">;
type Saved = Catalogue["saved"][number];
type Series = NonNullable<Answer<"visits.explore">["series"]>[number];

export function Explore() {
  const { id, role, accessRevision } = useMe();
  const { address } = useSite();
  const key = ["visits.dashboards", address, id, role.id, accessRevision];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api.call("visits.dashboards", {}),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const [opened, setOpened] = useState<Saved>();
  const client = useQueryClient();
  return (
    <Loaded from={{ ...list, data: list.error instanceof StaffRefusal ? undefined : list.data }}>
      {(catalogue) => (
        <Dashboard
          key={opened?.id ?? "new"}
          catalogue={catalogue}
          opened={opened}
          open={setOpened}
          reload={list.refetch}
          listFailed={list.isError}
          changed={(saved) => {
            client.setQueryData<Catalogue>(key, {
              ...catalogue,
              saved: [
                ...catalogue.saved.filter((item) => item.id !== opened?.id),
                ...(saved ? [saved] : []),
              ],
            });
            setOpened(saved);
          }}
        />
      )}
    </Loaded>
  );
}

interface DashboardProps {
  opened: Saved | undefined;
  catalogue: Catalogue;
  open: (item: Saved | undefined) => void;
  reload: () => Promise<object>;
  listFailed: boolean;
  changed: (item: Saved | undefined) => void;
}

function Dashboard({ opened, catalogue, open, changed, reload, listFailed }: DashboardProps) {
  const text = useWords(words);
  const visit = useWords(traffic);
  const { today, timeZone } = useClock();
  const { momentInside } = useFormat();
  const { id, role, accessRevision } = useMe();
  const { address } = useSite();
  const [editing, setEditing] = useState<number>();
  const [initial] = useState<Query>(() => ({
    first: addDays(today, -29),
    last: today,
    cards: [counts],
  }));
  const form = useForm<Saved["dashboard"]>({
    saved: opened?.dashboard ?? { name: "", query: initial },
    required: ["name"],
    check: ({ query }) => ({
      query: daysBetween(query.first, query.last) >= 92 ? text.shorter : undefined,
    }),
    save: async ({ name, query }) => {
      const result = await api.call("visits.save_dashboard", {
        dashboard: { name: name.trim(), query },
        ...(opened && { replace: { id: opened.id, revision: opened.revision } }),
      });
      if (typeof result === "string") {
        await reload();
        return { problem: text[result] };
      }
      changed(result);
    },
  });
  const { query } = form.values;
  const { first, last, cards } = query;
  const valid = daysBetween(first, last) < 92;
  const report = useQuery({
    queryKey: ["visits.explore", address, id, role.id, accessRevision, timeZone, today, query],
    queryFn: ({ signal }) => api.call("visits.explore", { query }, { signal }),
    enabled: valid,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const data = report.error ? undefined : report.data;
  const refresh = useRefresh(async () => {
    await Promise.all([report.refetch(), reload()]);
  });
  const change = (cards: Query["cards"]) => form.change("query", { ...query, cards });
  const select = async (id: string | null) => {
    if (!form.hasChanges || (await askToLeave()))
      open(catalogue.saved.find((item) => item.id === id));
  };
  const remove = async (item: Saved) => {
    const deleted = await api.call("visits.delete_dashboard", {
      id: item.id,
      revision: item.revision,
    });
    if (!deleted) {
      await reload();
      toast.error(text.changed);
      return;
    }
    changed(undefined);
    toast.success(text.deleted);
  };
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    onAction: () => setEditing(cards.length),
  };
  return (
    <Page
      title={text.explore}
      back={{ label: usePageNames().visits, link: <Link to="/visits" /> }}
      facts={
        data?.series && (
          <p>
            {data.latestAt === null ? visit.noLatest : visit.latest(momentInside(data.latestAt))}{" "}
            {visit.refreshed(momentInside(data.refreshedAt))} {visit.clock(zoneName(timeZone))}
          </p>
        )
      }
      actions={[{ ...refresh, isDisabled: !valid || report.isFetching }]}
      mainAction={cards.length < 6 ? add : undefined}
      more={
        opened
          ? [
              [
                {
                  label: text.remove,
                  icon: <Trash2 aria-hidden />,
                  isDisabled: form.isSaving,
                  asks: {
                    kind: "delete",
                    question: text.confirm(opened.dashboard.name),
                    consequence: text.consequence,
                    confirm: text.remove,
                  },
                  onAction: () => remove(opened),
                },
              ],
            ]
          : []
      }
      saving={{ submit: text.save, done: text.saved }}
    >
      {listFailed && <Notice tone="waiting">{text.oldList}</Notice>}
      <Form form={form}>
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          <SelectField
            label={text.dashboard}
            choices={catalogue.saved.map(({ id, dashboard }) => ({
              value: id,
              label: dashboard.name,
            }))}
            value={opened?.id ?? null}
            none={text.fresh}
            isDisabled={form.isSaving}
            onChange={(id) => {
              select(id).catch(reportError);
            }}
          />
          <TextField label={text.name} maxLength={80} {...form.field("name")} />
          <DateRangeField
            label={text.range}
            value={[first, last]}
            min={firstOfMonth(today, -25)}
            max={today}
            presets={[
              { label: visit.periods.today, days: [today, today] },
              { label: visit.periods.week, days: [addDays(today, -6), today] },
              { label: visit.periods.month, days: [addDays(today, -29), today] },
            ]}
            error={valid ? undefined : text.shorter}
            onChange={(days) => {
              if (days) form.change("query", { ...query, first: days[0], last: days[1] });
            }}
          />
        </div>
        <p className="text-muted-foreground">{text.shared}</p>
      </Form>
      {valid && (
        <Loaded from={{ ...report, data }}>
          {(answer) =>
            answer.series ? (
              <>
                {answer.status === "partial" && (
                  <Notice tone="waiting">
                    {text.partial} {answer.mixedTimeZones && visit.newZone}
                  </Notice>
                )}
                {cards.some((card) => card.kind !== "counts") && (
                  <Notice>{answer.linked ? text.consent : text.noIdentity}</Notice>
                )}
              </>
            ) : answer.status === "disabled" ? (
              <Empty title={visit.disabled}>{visit.disabledHelp}</Empty>
            ) : (
              <Notice tone="bad" title={text[answer.status]}>
                {answer.status === "unavailable" && text.retry}
              </Notice>
            )
          }
        </Loaded>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {cards.map((card, index) => {
          const series = data?.series?.[index];
          const title = titleOf(text, card);
          return (
            <div key={index} className="grid min-w-0 grid-cols-1 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <h2 className="text-base">{text.kinds[card.kind]}</h2>
                <div className="flex items-center">
                  <Button
                    label={text.edit}
                    about={title}
                    icon={<Pencil aria-hidden />}
                    variant="quiet"
                    onAction={() => setEditing(index)}
                  />
                  {cards.length > 1 && (
                    <Button
                      label={text.drop}
                      about={title}
                      icon={<Trash2 aria-hidden />}
                      variant="quiet"
                      isIconOnly
                      onAction={() => change(cards.toSpliced(index, 1))}
                    />
                  )}
                </div>
              </div>
              {series && (card.kind === "counts" || (data?.series && data.linked)) ? (
                <Result card={card} series={series} title={title} />
              ) : (
                <p className="wrap-anywhere">{title}</p>
              )}
              <p className="text-muted-foreground max-w-prose">{text.hints[card.kind]}</p>
            </div>
          );
        })}
      </div>
      {editing !== undefined && (
        <EditReport
          card={cards[editing] ?? counts}
          catalogue={catalogue}
          result={data}
          title={editing === cards.length ? text.add : text.edit}
          close={() => setEditing(undefined)}
          apply={(card) => change(cards.toSpliced(editing, 1, card))}
        />
      )}
    </Page>
  );
}

function Result({
  card,
  series: { rows, omitted },
  title,
}: {
  card: Card;
  series: Series;
  title: string;
}) {
  const text = useWords(words);
  const { day, number } = useFormat();
  const money = useMoney();
  const hasMoney = rows.some((row) => row.paid.some((amount) => amount.$money !== null));
  const names = rows.map(({ label }, index) => {
    if (card.kind === "funnel") {
      const step = card.steps[index];
      return [
        text.step(index + 1),
        label ?? text.all,
        step?.filter && dimension(text, step.filter.by) + " = " + step.filter.value,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (!label) return card.kind === "attribution" ? text.credit : text.unnamed;
    return card.kind === "retention" || (card.kind === "counts" && card.by === "day")
      ? day(label)
      : label;
  });
  const table =
    hasMoney ||
    card.kind === "retention" ||
    card.kind === "journeys" ||
    (card.kind === "counts" && card.by === "page");
  const head =
    card.kind === "retention" ? text.cohort : "by" in card ? dimension(text, card.by) : text.path;
  return (
    <>
      {!rows.length || table ? (
        <div className="ui-panel grid min-w-0 grid-cols-1 gap-3 overflow-x-auto">
          <h3 className="wrap-anywhere">{title}</h3>
          {!rows.length ? (
            <p>{text.zero}</p>
          ) : (
            <NumbersTable
              label={title}
              head={[
                head,
                ...(card.kind === "retention" ? [text.returned, text.eligible] : [text.count]),
                ...(hasMoney ? [text.paid] : []),
              ]}
              rows={rows.map(({ count, eligible, paid }, i) => ({
                id: String(i),
                cells: [
                  names[i],
                  number(count),
                  ...(eligible === undefined ? [] : [number(eligible)]),
                  ...(hasMoney ? [paid.map(money).filter(Boolean).join(" · ")] : []),
                ],
              }))}
            />
          )}
        </div>
      ) : (
        <Bars
          title={title}
          items={rows.map(({ count }, i) => ({ label: names[i] ?? "", value: count }))}
          format={number}
        />
      )}
      {omitted > 0 && <p>{text.omitted(omitted)}</p>}
    </>
  );
}
