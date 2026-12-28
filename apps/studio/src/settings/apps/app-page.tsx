import {
  DataTable,
  Form,
  Loaded,
  Mark,
  Notice,
  Section,
  TextField,
  toast,
  useCursorPages,
  useForm,
  useFormat,
  useUi,
  openView,
  type Action,
  type Column,
  type Tone,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Send } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { homeLink } from "../../shell/places.ts";
import { useSite } from "../../shell/site.ts";
import { words as settingsWords } from "../words.ts";
import {
  type Message,
  messagesQuery,
  type Receiver,
  receiversQuery,
  refreshReceivers,
} from "./data.ts";
import { words } from "./words.ts";

export function AppPage() {
  const { name } = getRouteApi("/studio/settings/apps/$name").useParams();
  const query = useQuery({ ...receiversQuery, refetchInterval: 5000 });
  return (
    <Loaded from={query}>
      {(receivers) => {
        const receiver = receivers.find((one) => one.name === name);
        return receiver ? <OneApp key={name} receiver={receiver} /> : <NotFound />;
      }}
    </Loaded>
  );
}

/** Where one app is, and what it got. */
function OneApp({ receiver }: { receiver: Receiver }) {
  const text = useWords(words);
  const client = useQueryClient();
  const { name, hasAddress, isOff, events, revision } = receiver;
  const { fromHome } = getRouteApi("/studio/settings/apps/$name").useSearch();
  const site = useSite();
  const { home } = usePageNames();
  const { apps } = useWords(settingsWords).pages;
  const isOwner = useCan()("staff.edit");
  const resume: Action = {
    label: text.resume,
    asks: {
      kind: "allow",
      question: text.resumeTitle(name),
      consequence: text.resumeWhy,
      confirm: text.resume,
    },
    onAction: async () => {
      try {
        await api.call("receivers.resume", { name, revision });
        toast.success(text.resumed);
      } finally {
        await refreshReceivers(client);
      }
    },
  };
  return (
    <Page
      title={name}
      back={
        fromHome
          ? { label: home, link: <Link {...homeLink(site)} /> }
          : { label: apps, link: <Link to="/settings/apps" /> }
      }
      facts={
        <p className="wrap-anywhere">
          {events.length ? text.events(events.join(", ")) : text.byCode}
        </p>
      }
      saving={{ done: text.done }}
      {...(hasAddress &&
        !isOff && {
          actions: [
            {
              label: text.test,
              icon: <Send aria-hidden />,
              onAction: async () => {
                await api.call("receivers.try", { name });
                toast.success(text.tested);
                await refreshReceivers(client);
              },
            },
          ],
        })}
    >
      <div className="grid gap-4">
        <div className="grid max-w-lg gap-5">
          {isOff && (
            <Notice tone="bad" actions={isOwner ? [resume] : []}>
              {text.offWhy(name)}
            </Notice>
          )}
          {!hasAddress && <Notice tone="waiting">{text.missing}</Notice>}
          {isOwner ? (
            <Address receiver={receiver} />
          ) : (
            <p className="text-muted-foreground text-pretty">{text.ownersOnly}</p>
          )}
        </div>
        <Messages receiver={receiver} />
      </div>
    </Page>
  );
}

function Address({ receiver: { name, address } }: { receiver: Receiver }) {
  const text = useWords(words);
  const client = useQueryClient();
  const form = useForm<{ address: string }>({
    saved: { address: address ?? "" },
    save: async (values) => {
      await api.call("receivers.set_address", { name, address: values.address.trim() || null });
      await refreshReceivers(client);
    },
  });
  return (
    <Form form={form}>
      <TextField label={text.address} hint={text.addressHint} {...form.field("address")} />
    </Form>
  );
}

const tones: Record<Message["state"], Tone> = {
  waiting: "waiting",
  taken: "good",
  failed: "bad",
  dropped: "neutral",
};

function Messages({ receiver }: { receiver: Receiver }) {
  const { name, revision, hasAddress, isOff } = receiver;
  const client = useQueryClient();
  const text = useWords(words);
  const { momentInside, number } = useFormat();
  const { texts } = useUi();
  const all = { id: "all", name: text.all, view: {} };
  const failed = { id: "failed", name: text.failed, count: receiver.failed, view: {} };
  const [view, setView] = useState(openView(receiver.failed ? failed : all));
  const failedOnly = view.id === failed.id;
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...messagesQuery(name, cursor, failedOnly),
    placeholderData: keepPreviousData,
    // A test arrives within seconds.
    refetchInterval: 5000,
  });
  const { data } = query;
  const reference = ({ event, id }: Message) => `${id.slice(-12)} · ${event ?? text.own}`;
  const actionsOf = (message: Message): Action[][] => {
    const { id, attempt, retained } = message;
    const copy: Action = {
      label: text.copy,
      onAction: async () => {
        await navigator.clipboard.writeText(id);
        toast.success(texts.copied);
      },
    };
    if (message.state !== "failed") return [[copy]];
    const decide = async (action: "receivers.send_again" | "receivers.dismiss") => {
      try {
        await api.call(action, { name, id, attempt, revision });
        toast.success(action === "receivers.send_again" ? text.isAgain : text.dismissed);
      } finally {
        await refreshReceivers(client);
      }
    };
    const again: Action = {
      label: text.again,
      asks: {
        kind: "send",
        question: text.againTitle(reference(message), name),
        consequence: text.againWhy,
        confirm: text.again,
      },
      onAction: () => decide("receivers.send_again"),
    };
    const dismiss: Action = {
      label: text.dismiss,
      asks: {
        kind: "stop",
        question: text.dismissTitle(reference(message), name),
        consequence: text.dismissWhy,
        confirm: text.dismiss,
      },
      onAction: () => decide("receivers.dismiss"),
    };
    return [retained && hasAddress && !isOff ? [again, dismiss] : [dismiss], [copy]];
  };
  const columns: Column<Message>[] = [
    { name: "when", label: text.when, cell: ({ madeAt }) => momentInside(madeAt) },
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: ({ state, retained }) => (
        <Mark tone={tones[state]}>
          {state === "failed" && !retained ? text.expired : text.states[state]}
        </Mark>
      ),
    },
    {
      name: "tries",
      label: text.tries,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ tries }) => number(tries),
    },
    {
      name: "lastTry",
      label: text.lastTry,
      onPhone: "hidden",
      cell: ({ triedAt }) => triedAt !== null && momentInside(triedAt),
    },
    {
      name: "answer",
      label: text.answer,
      isText: true,
      cell: ({ status, answer, problem, triedAt }) =>
        triedAt !== null &&
        [status === null ? text.noAnswer : `HTTP ${status}`, answer, problem]
          .filter(Boolean)
          .join(" "),
    },
  ];
  return (
    <Section title={text.messages} description={text.messagesWhy}>
      <DataTable
        label={text.messages}
        rows={data?.items}
        title={{ name: "event", label: text.event, textOf: reference }}
        actionsOf={actionsOf}
        columns={columns}
        view={view}
        onView={setView}
        views={[all, failed]}
        empty={{ title: failedOnly ? text.cleared : text.none }}
        pages={pages(data?.next)}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
      />
    </Section>
  );
}
