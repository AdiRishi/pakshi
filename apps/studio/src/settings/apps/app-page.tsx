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
  openView,
  type Column,
  type Tone,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Send } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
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
  const query = useQuery(receiversQuery);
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
  const { name, address, isOff } = receiver;
  const form = useForm<{ address: string }>({
    saved: { address: address ?? "" },
    save: async (values) => {
      await api.call("receivers.set_address", { name, address: values.address.trim() || null });
      await refreshReceivers(client);
    },
  });
  return (
    <Page
      title={name}
      back={{ label: text.title, link: <Link to="/settings/apps" /> }}
      saving={{ done: text.done }}
      {...(address !== null &&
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
      <div className="grid gap-10">
        <div className="grid max-w-lg gap-5">
          {isOff && <Notice tone="bad">{text.offWhy(name)}</Notice>}
          <Form form={form}>
            <TextField label={text.address} hint={text.addressHint} {...form.field("address")} />
          </Form>
        </div>
        <Messages receiver={receiver} />
      </div>
    </Page>
  );
}

const tones: Record<Message["state"], Tone> = { waiting: "waiting", taken: "good", failed: "bad" };

function Messages({ receiver: { name, failed, address, isOff } }: { receiver: Receiver }) {
  const text = useWords(words);
  const { momentInside, number } = useFormat();
  const client = useQueryClient();
  const all = { id: "all", name: text.messages, view: {} };
  const [view, setView] = useState(openView(all));
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...messagesQuery(name, cursor),
    placeholderData: keepPreviousData,
    // A test arrives within seconds.
    refetchInterval: 5000,
  });
  const { data } = query;
  const canSendAgain = failed > 0 && address !== null && !isOff;
  const columns: Column<Message>[] = [
    { name: "when", label: text.when, cell: ({ madeAt }) => momentInside(madeAt) },
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: ({ state }) => <Mark tone={tones[state]}>{text.states[state]}</Mark>,
    },
    {
      name: "tries",
      label: text.tries,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ tries }) => number(tries),
    },
    {
      name: "answer",
      label: text.answer,
      isText: true,
      cell: ({ status, answer, triedAt }) =>
        triedAt !== null && [status ?? text.noAnswer, answer].filter(Boolean).join(" "),
    },
  ];
  return (
    <Section
      title={text.messages}
      description={text.messagesWhy}
      action={
        canSendAgain
          ? {
              label: text.again,
              asks: {
                kind: "send",
                question: text.againTitle(failed, name),
                consequence: text.againWhy,
                confirm: text.again,
              },
              onAction: async () => {
                await api.call("receivers.send_again", { name });
                toast.success(text.isAgain);
                await refreshReceivers(client);
              },
            }
          : undefined
      }
    >
      <DataTable
        label={text.messages}
        rows={data?.items}
        title={{ name: "event", label: text.event, textOf: ({ event }) => event ?? text.own }}
        columns={columns}
        view={view}
        onView={setView}
        views={[all]}
        empty={{ title: text.none, text: text.noneWhy }}
        pages={pages(data?.next)}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
      />
    </Section>
  );
}
