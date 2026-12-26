import {
  askAndRun,
  Button,
  Empty,
  Loaded,
  Mark,
  ProgressBar,
  StepForm,
  TextField,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState, type ReactElement } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { wayOf } from "../../lists/way.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { toParcel, type Parcel } from "./parcels.ts";
import { inTurns } from "./turns.ts";
import { useColumn } from "./use-column.ts";
import { words } from "./words.ts";

/** Sends the orders that somebody chose in the list, or else those that have waited longest. */
export function SendPage() {
  const chosen = useLocation({ select: ({ state }) => state.parcels });
  const waiting = useQuery({
    ...ask("orders.list", { show: "to_send", search: null, cursor: null, limit: 100 }),
    enabled: chosen === undefined,
  });
  const names = usePageNames();
  const text = useWords(words);
  const back = {
    label: names.orders,
    link: <Link to="/orders" search={wayOf("orders.list")?.address ?? {}} />,
  };
  if (chosen) return <Parcels chosen={chosen} back={back} />;
  if (waiting.data) return <Parcels chosen={waiting.data.items.map(toParcel)} back={back} />;
  return (
    <Page title={text.sendMany("")} back={back}>
      <Loaded from={waiting}>{() => null}</Loaded>
    </Page>
  );
}

interface ParcelsProps {
  chosen: readonly Parcel[];
  back: { readonly label: string; readonly link: ReactElement };
}

function Parcels({ chosen, back }: ParcelsProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const { explain } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [parcels, setParcels] = useState(chosen);
  const [done, setDone] = useState<number>();
  const count = number(parcels.length);

  const form = useForm<{ numbers: Readonly<Record<string, string>> }>({
    saved: { numbers: {} },
    check: ({ numbers }) =>
      Object.fromEntries(
        twice(parcels.map(({ id }) => [id, numbers[id]?.trim() ?? ""])).map((id) => [
          `numbers.${id}`,
          text.twice,
        ]),
      ),
    save: async ({ numbers }) => {
      const without = parcels.filter(({ id }) => !numbers[id]?.trim()).length;
      if (without === 0) return sendAll(numbers);
      let refused: Awaited<ReturnType<typeof sendAll>>;
      await askAndRun(
        {
          kind: "send",
          question: text.sendWithoutTitle(without, number(without)),
          consequence: text.sendWithoutWhy,
          confirm: text.sendMany(count),
        },
        async () => {
          refused = await sendAll(numbers);
        },
      );
      // Without an answer nothing is saved, and what somebody typed stays.
      return refused ?? {};
    },
  });

  async function sendAll(numbers: Readonly<Record<string, string>>) {
    const at = Date.now();
    setDone(0);
    const failed = new Map<string, string>();
    await inTurns(parcels, async ({ id }) => {
      try {
        const tracking = numbers[id]?.trim() || null;
        await api.call("orders.send", { id, tracking, canTakeBack: true });
      } catch (error) {
        failed.set(id, explain(error instanceof Error ? error : new Error(String(error))));
      }
      setDone((now = 0) => now + 1);
    });
    setDone(undefined);
    await refreshShopAndMoney(client);
    const sent = parcels.filter(({ id }) => !failed.has(id));
    if (!failed.size) {
      const justDone = {
        orders: sent.map(({ id, name }) => ({ id, name })),
        step: "sent",
        at,
      } as const;
      await navigate({ to: "/orders", search: { list: "to_send" }, state: { justDone } });
      return undefined;
    }
    if (sent.length) toast.success(text.areSent(sent.length, number(sent.length)));
    setParcels((now) => now.filter(({ id }) => failed.has(id)));
    return { mistakes: Object.fromEntries([...failed].map(([id, why]) => [`numbers.${id}`, why])) };
  }

  const column = useColumn((from, lines) => {
    const below = parcels.slice(from, from + lines.length);
    const filled = below.map(({ id }, index) => [id, lines[index]?.trim() ?? ""] as const);
    form.change("numbers", { ...form.values.numbers, ...Object.fromEntries(filled) });
  });

  const title = text.sendManyTitle(parcels.length, count);
  if (!parcels.length)
    return (
      <Page title={title} back={back}>
        <Empty title={text.none.to_send} />
      </Page>
    );
  return (
    <Page title={title} back={back} facts={text.sendManyWhy}>
      <div className="max-w-3xl">
        <StepForm
          form={form}
          submit={text.sendMany(count)}
          needsPerson={{ kind: "send", consequence: text.sendManyEmails(parcels.length, count) }}
          takesFocus
        >
          <div ref={column} className="border-border divide-border divide-y border-y">
            {parcels.map(({ id, name, buyer, town, missing }) => (
              <div key={id} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="font-semibold wrap-anywhere">
                    {name} {buyer}
                  </p>
                  <p className="text-muted-foreground flex flex-wrap gap-x-3">
                    {town}
                    {missing > 0 && <Mark tone="bad">{text.itemsMissing(missing)}</Mark>}
                  </p>
                </div>
                <div className="flex min-w-0 flex-1 basis-64 items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <TextField
                      label={text.trackingOf(name)}
                      placeholder={text.tracking}
                      isLabelHidden
                      isScanned
                      value={form.values.numbers[id] ?? ""}
                      onChange={(typed) =>
                        form.change("numbers", { ...form.values.numbers, [id]: typed })
                      }
                      error={form.mistakeAt(`numbers.${id}`)}
                    />
                  </div>
                  <Button
                    label={text.notNow}
                    about={text.order(name)}
                    variant="quiet"
                    isIconOnly
                    icon={<X aria-hidden />}
                    onAction={() => setParcels((now) => now.filter((one) => one.id !== id))}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground">{text.sendManyEmails(parcels.length, count)}</p>
          {done !== undefined && <ProgressBar label={title} done={done} of={parcels.length} />}
        </StepForm>
      </div>
    </Page>
  );
}

/** The IDs of those whose number another one has too. */
function twice(all: readonly (readonly [id: string, number: string])[]) {
  const byNumber = Map.groupBy(all, ([, number]) => number);
  return all
    .filter(([, number]) => number !== "" && (byNumber.get(number)?.length ?? 0) > 1)
    .map(([id]) => id);
}
