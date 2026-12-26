import {
  askAndRun,
  Button,
  Empty,
  Loaded,
  Mark,
  Notice,
  ProgressBar,
  StepForm,
  TextField,
  TextLink,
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
import type { OrderStatus } from "../data.ts";
import { toParcel, type Parcel } from "./parcels.ts";
import { inTurns } from "./turns.ts";
import { useColumn } from "./use-column.ts";
import { useScanOnButton } from "./use-scan-on-button.ts";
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

interface Gone {
  readonly name: string;
  readonly is: OrderStatus;
}

interface ParcelsProps {
  chosen: readonly Parcel[];
  back: { readonly label: string; readonly link: ReactElement };
}

function Parcels({ chosen, back }: ParcelsProps) {
  const text = useWords(words);
  const { number, day } = useFormat();
  const { explain } = useUi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [parcels, setParcels] = useState(chosen);
  const [done, setDone] = useState<number>();
  /** Those that somebody else has sent or cancelled in the meantime. */
  const [gone, setGone] = useState<readonly Gone[]>([]);
  /** What somebody pasted into the field of this order and that doesn't fit. */
  const [unfit, setUnfit] = useState<{ readonly id: string; readonly why: string }>();
  const [isOneTooMany, setIsOneTooMany] = useState(false);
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
    const sent = new Map<Parcel, string>();
    const failed = await inTurns(parcels, async (parcel) => {
      const { id } = parcel;
      try {
        const tracking = numbers[id]?.trim() || null;
        const answer = await api.call("orders.send", { id, tracking, canTakeBack: true });
        sent.set(parcel, answer.parcel);
      } finally {
        setDone((now = 0) => now + 1);
      }
    });
    setDone(undefined);
    await refreshShopAndMoney(client);
    if (!failed.size) {
      const justDone = {
        orders: [...sent].map(([{ id, name }, parcel]) => ({ id, name, parcel })),
        step: "sent",
        at,
      } as const;
      await navigate({ to: "/orders", search: { list: "to_send" }, state: { justDone } });
      return undefined;
    }
    if (sent.size) toast.success(text.areSent(sent.size, number(sent.size)));
    const status = new Map<Parcel, OrderStatus>();
    await inTurns([...failed.keys()], async (parcel) => {
      const now = await api.call("orders.get", { order: parcel.name });
      if (now.status !== "to_send" && now.status !== "part_sent") status.set(parcel, now.status);
    });
    setGone((now) => [...now, ...[...status].map(([{ name }, is]) => ({ name, is }))]);
    const left = [...failed].filter(([parcel]) => !status.has(parcel));
    setParcels(left.map(([parcel]) => parcel));
    return {
      mistakes: Object.fromEntries(left.map(([{ id }, why]) => [`numbers.${id}`, explain(why)])),
    };
  }

  function write(numbers: Readonly<Record<string, string>>) {
    setUnfit(undefined);
    setIsOneTooMany(false);
    form.change("numbers", { ...form.values.numbers, ...numbers });
  }

  const column = useColumn((from, lines) => {
    const below = parcels.slice(from);
    const [first] = below;
    const pasted = lines.map((line) => line.trim());
    const why =
      pasted.length > below.length
        ? text.tooMany(pasted.length, below.length)
        : pasted.some((line) => line && !isNumber(line))
          ? text.onlyNumbers
          : undefined;
    if (why && first) return setUnfit({ id: first.id, why });
    write(
      Object.fromEntries(
        below.slice(0, pasted.length).map(({ id }, index) => [id, pasted[index] ?? ""]),
      ),
    );
  });
  // The packer has to look which label belongs to nothing here, so nothing is sent before they do.
  const around = useScanOnButton(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setIsOneTooMany(true);
  });

  const title = text.sendManyTitle(parcels.length, count);
  const whatIsGone = gone.length > 0 && (
    <Notice tone="waiting" title={text.goneTitle}>
      <ul>
        {gone.map(({ name, is }) => (
          <li key={name}>
            <OrderLink name={name} />: {text.status[is]}
          </li>
        ))}
      </ul>
    </Notice>
  );
  if (!parcels.length)
    return (
      <Page title={text.sendMany("")} back={back}>
        {whatIsGone || <Empty title={text.none.to_send} />}
      </Page>
    );
  return (
    <Page title={title} back={back} facts={text.sendManyWhy}>
      <div ref={around} className="grid max-w-3xl gap-5">
        {whatIsGone}
        <StepForm
          form={form}
          submit={text.sendMany(count)}
          needsPerson={{ kind: "send", consequence: text.sendManyEmails(parcels.length, count) }}
          takesFocus
        >
          <div ref={column} className="border-border divide-border divide-y border-y">
            {parcels.map(({ id, name, buyer, town, missing, comesOn }) => (
              <div key={id} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="font-semibold wrap-anywhere">
                    <OrderLink name={name} /> {buyer}
                  </p>
                  <p className="text-muted-foreground flex flex-wrap gap-x-3">
                    {town}
                    {comesOn && <Mark tone="waiting">{text.waitsUntil(day(comesOn))}</Mark>}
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
                      onChange={(typed) => write({ [id]: typed })}
                      error={unfit?.id === id ? unfit.why : form.mistakeAt(`numbers.${id}`)}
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
          {isOneTooMany && (
            <p ref={takeFocus} role="alert" tabIndex={-1} className="text-destructive outline-none">
              {text.oneTooMany}
            </p>
          )}
          {done !== undefined && <ProgressBar label={title} done={done} of={parcels.length} />}
        </StepForm>
      </div>
    </Page>
  );
}

const takeFocus = (element: HTMLElement | null) => element?.focus();

/** It opens beside this page, which has numbers that nobody has saved. */
const OrderLink = ({ name }: { name: string }) => (
  <TextLink link={<Link to="/orders/$order" params={{ order: name }} target="_blank" />}>
    {name}
  </TextLink>
);

/** Tells what somebody copied out of a table from its heading, and from two columns of it. */
const isNumber = (line: string) => /\d/u.test(line) && !line.includes("\t");

/** The IDs of those whose number another one has too, however somebody typed it. */
function twice(all: readonly (readonly [id: string, number: string])[]) {
  const same = (number: string) => number.replaceAll(/\s/gu, "").toUpperCase();
  const byNumber = Map.groupBy(all, ([, number]) => same(number));
  return all
    .filter(([, number]) => number !== "" && (byNumber.get(same(number))?.length ?? 0) > 1)
    .map(([id]) => id);
}
